package market

import (
	"context"
	"encoding/json"
	"golang.org/x/text/encoding/simplifiedchinese"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

const qq = "https://gu.qq.com/"

func securityType(key string) string {
	if !ValidKey(key) {
		return ""
	}
	switch key[:3] {
	case "sh5", "sz1":
		return "etf"
	case "sh6", "sz0", "sz3":
		return "stock"
	}
	return ""
}

// Benchmarks have published index levels, but cannot be added as securities.
func historyType(key string) string {
	switch key {
	case "sh000300", "sh000905", "sh000016":
		return "index"
	}
	return securityType(key)
}

func (c *Client) findSecurities(ctx context.Context, q string) []Item {
	b, e := c.get(ctx, "https://smartbox.gtimg.cn/s3/?v=2&q="+url.QueryEscape(q)+"&t=all", qq)
	if e != nil {
		return nil
	}
	line := strings.TrimSpace(string(b))
	if !strings.HasPrefix(line, `v_hint="`) {
		return nil
	}
	line = strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(line, `v_hint="`), ";"), `"`)
	var out []Item
	for _, s := range strings.Split(line, "^") {
		row := strings.Split(s, "~")
		if len(row) < 5 {
			continue
		}
		key := row[0] + row[1]
		kind := securityType(key)
		if kind == "" || !slices.Contains([]string{"ETF", "GP-A", "LOF", "JJ", "KJ", "FUND", "GP-K"}, row[4]) {
			continue
		}
		name, e := strconv.Unquote(`"` + row[2] + `"`)
		if e != nil || name == "" {
			continue
		}
		out = append(out, Item{Key: key, Name: name, Kind: kind, Category: row[4]})
	}
	return out
}

func parseTencent(b []byte, keys []string) (map[string]Quote, map[string]Item) {
	out := map[string]Quote{}
	names := map[string]Item{}
	dec, _ := simplifiedchinese.GBK.NewDecoder().Bytes(b)
	for _, line := range strings.Split(string(dec), ";") {
		code, val, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		key := strings.TrimPrefix(code, "v_")
		if !slices.Contains(keys, key) || securityType(key) == "" {
			continue
		}
		a := strings.Split(strings.Trim(val, "\""), "~")
		if len(a) < 33 || a[2] != key[2:] || a[1] == "" {
			continue
		}
		names[key] = Item{Key: key, Name: a[1], Kind: securityType(key)}
		t, e := time.Parse("20060102150405", a[30])
		p := number(a[3])
		if e != nil || !validPrice(p) || !validDay(t.Format(time.DateOnly)) {
			continue
		}
		out[key] = Quote{Date: t.Format(time.DateOnly), Time: t.Format("15:04"), Price: p, Prev: number(a[4]), Source: "腾讯行情"}
	}
	return out, names
}
func (c *Client) securityItem(ctx context.Context, key string) (Item, bool) {
	if securityType(key) == "" {
		return Item{}, false
	}
	b, _ := c.get(ctx, "https://qt.gtimg.cn/q="+key, qq)
	_, names := parseTencent(b, []string{key})
	it, ok := names[key]
	return it, ok
}
func (c *Client) securityQuotes(ctx context.Context, keys []string) map[string]Quote {
	if len(keys) == 0 {
		return map[string]Quote{}
	}
	b, _ := c.get(ctx, "https://qt.gtimg.cn/q="+strings.Join(keys, ","), qq)
	quotes, _ := parseTencent(b, keys)
	return quotes
}

type KLine struct {
	Day    [][]json.RawMessage
	Qfqday [][]json.RawMessage
	Qt     map[string][]json.RawMessage
}

func (c *Client) kline(ctx context.Context, key, args string) KLine {
	address := "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=" + key + ",day," + args
	b, e := c.get(ctx, address, qq)
	var res struct{ Data map[string]KLine }
	if e != nil || json.Unmarshal(b, &res) != nil {
		return KLine{}
	}
	return res.Data[key]
}
func rowPrice(row []json.RawMessage) (string, float64) {
	if len(row) < 3 {
		return "", 0
	}
	return strings.Trim(string(row[0]), "\""), number(string(row[2]))
}

func (c *Client) exchange(ctx context.Context, key string, old Series) (Series, error) {
	s := Series{Item: Item{Key: key, Kind: historyType(key)}, Source: "腾讯行情"}
	if s.Kind == "" {
		return s, errEmpty
	}
	ch := make(chan KLine, 1)
	if s.Kind == "index" {
		close(ch)
	} else {
		go func() { ch <- c.kline(ctx, key, ",,640,qfq") }()
	}
	raw := c.kline(ctx, key, ",,2000,")
	qfq := <-ch
	if info := raw.Qt[key]; len(info) > 2 && strings.Trim(string(info[2]), "\"") == key[2:] {
		_ = json.Unmarshal(info[1], &s.Name)
	}
	if s.Name == "" || len(raw.Day) == 0 {
		return s, errEmpty
	}
	adj := make(map[string]float64)
	for _, row := range qfq.Qfqday {
		d, p := rowPrice(row)
		if validPrice(p) {
			adj[d] = p
		}
	}
	// The adjusted endpoint caps its response at about 640 records even if
	// more were requested. Backfill older pages without mixing valuation bases.
	// Reuse the older adjusted history only when the overlapping basis agrees.
	if len(qfq.Qfqday) > 0 {
		oldest, _ := rowPrice(qfq.Qfqday[0])
		stable := false
		for _, p := range old.Points {
			if p.Date == oldest && p.Adjusted > 0 && adj[oldest] == p.Adjusted {
				stable = true
			}
		}
		if stable {
			for _, p := range old.Points {
				if p.Date < oldest && p.Adjusted > 0 {
					adj[p.Date] = p.Adjusted
				}
			}
		}
		var missing []string
		for _, r := range raw.Day {
			d, _ := rowPrice(r)
			if validDay(d) && d < oldest && adj[d] == 0 {
				missing = append(missing, d)
			}
		}
		for len(missing) > 0 {
			n := min(600, len(missing))
			page := c.kline(ctx, key, missing[0]+","+missing[n-1]+",640,qfq")
			for _, r := range page.Qfqday {
				d, p := rowPrice(r)
				if validPrice(p) {
					adj[d] = p
				}
			}
			missing = missing[n:]
		}
	}
	now := time.Now().In(Shanghai)
	for _, row := range raw.Day {
		d, p := rowPrice(row)
		if !validDay(d) || !validPrice(p) || (d == now.Format(time.DateOnly) && now.Hour() < 15) {
			continue
		}
		point := Point{Date: d, Price: p, Adjusted: adj[d]}
		if len(row) > 6 {
			var info struct{ FHcontent string }
			if json.Unmarshal(row[6], &info) == nil {
				point.Event = info.FHcontent
			}
		}
		s.Points = append(s.Points, point)
	}
	if len(s.Points) == 0 {
		return s, errEmpty
	}
	if s.Kind != "index" && len(adj) == 0 {
		s.Warning = "复权序列暂不可用，分析使用收盘价"
	}
	s.Points = merge(nil, s.Points)
	return s, nil
}
func (c *Client) exchangeMinutes(ctx context.Context, key string) (Intraday, error) {
	out := Intraday{Source: "腾讯分时成交价"}
	b, e := c.get(ctx, "https://web.ifzq.gtimg.cn/appstock/app/minute/query?code="+key, qq)
	if e != nil {
		return out, e
	}
	var a struct {
		Data map[string]struct {
			Data struct {
				Data []string
				Date string
			}
		}
	}
	if json.Unmarshal(b, &a) != nil {
		return out, errEmpty
	}
	v := a.Data[key].Data
	d, e := time.Parse("20060102", v.Date)
	if e != nil || !validDay(d.Format(time.DateOnly)) {
		return out, errEmpty
	}
	out.Date = d.Format(time.DateOnly)
	for _, str := range v.Data {
		row := strings.Fields(str)
		if len(row) < 2 || len(row[0]) != 4 {
			continue
		}
		if p := number(row[1]); validPrice(p) {
			out.Points = append(out.Points, Minute{row[0][:2] + ":" + row[0][2:], p})
		}
	}
	if len(out.Points) == 0 {
		return out, errEmpty
	}
	return out, nil
}
