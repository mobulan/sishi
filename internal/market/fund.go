package market

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const east = "https://fund.eastmoney.com/"

func number(s string) float64 {
	v, err := strconv.ParseFloat(strings.Trim(s, " \t\""), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}
func (c *Client) findFunds(ctx context.Context, q string) []Item {
	b, e := c.get(ctx, "https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key="+url.QueryEscape(q), east)
	var obj struct {
		Datas []struct {
			Code, Name   string
			FundBaseInfo struct {
				FCODE, FTYPE, FUNDTYPE string
				MINSG                  json.RawMessage
			}
		}
	}
	if e != nil || json.Unmarshal(b, &obj) != nil {
		return nil
	}
	var out []Item
	for _, data := range obj.Datas {
		f := data.FundBaseInfo
		if !ValidKey("f"+data.Code) || data.Name == "" || f.FCODE != data.Code {
			continue
		}
		kind := "fund"
		if f.FUNDTYPE == "005" || strings.Contains(f.FTYPE, "货币") {
			kind = "money"
		}
		out = append(out, Item{Key: "f" + data.Code, Name: data.Name, Kind: kind, Min: number(string(f.MINSG)), Category: f.FTYPE})
	}
	return out
}

// Each selected declaration must be a JSON literal. Do not execute provider JavaScript.
func field(script, key string) string {
	re := regexp.MustCompile(`\bvar\s+` + regexp.QuoteMeta(key) + `\s*=\s*([^;]+);`)
	m := re.FindStringSubmatch(script)
	if len(m) < 2 {
		return ""
	}
	return strings.TrimSpace(m[1])
}
func literal(s, k string) string {
	var str string
	_ = json.Unmarshal([]byte(field(s, k)), &str)
	return str
}
func tradeDay(ms int64) string { return time.UnixMilli(ms).In(Shanghai).Format(time.DateOnly) }
func parseFund(b []byte, key string) (Series, error) {
	js := string(b)
	s := Series{Item: Item{Key: key, Name: literal(js, "fS_name"), Kind: "fund", Min: number(field(js, "fund_minsg"))}, Source: "天天基金"}
	if "f"+literal(js, "fS_code") != key || s.Name == "" {
		return s, errors.New("基金代码不匹配或未找到基金")
	}
	if field(js, "ishb") == "true" {
		s.Kind = "money"
		var rows [][2]*float64
		if json.Unmarshal([]byte(field(js, "Data_millionCopiesIncome")), &rows) != nil {
			return s, errEmpty
		}
		for _, row := range rows {
			if row[0] == nil || row[1] == nil || math.Abs(*row[1]) > 1000 {
				continue
			}
			d := tradeDay(int64(*row[0]))
			if validDay(d) {
				s.Points = append(s.Points, Point{Date: d, Price: 1, Income: *row[1]})
			}
		}
	} else {
		var rows []struct {
			X            int64
			Y            float64
			EquityReturn *float64
			UnitMoney    string
		}
		if json.Unmarshal([]byte(field(js, "Data_netWorthTrend")), &rows) != nil {
			return s, errEmpty
		}
		for _, row := range rows {
			d := tradeDay(row.X)
			if !validDay(d) || !validPrice(row.Y) {
				continue
			}
			point := Point{Date: d, Price: row.Y, Event: strings.TrimSpace(row.UnitMoney)}
			if point.Event != "" && row.EquityReturn != nil {
				r := *row.EquityReturn / 100
				if r > -1 && r < 10 {
					point.Return = &r
				}
			}
			s.Points = append(s.Points, point)
		}
	}
	if len(s.Points) == 0 {
		return s, errEmpty
	}
	s.Points = merge(nil, s.Points)
	return s, nil
}
func (c *Client) fund(ctx context.Context, key string, old Series) (Series, error) {
	b, err := c.get(ctx, east+"pingzhongdata/"+key[1:]+".js", east+key[1:]+".html")
	var s Series
	if err == nil {
		s, err = parseFund(b, key)
	}
	if err != nil {
		s = old
	}
	// The full chart is sometimes one publication behind the historical NAV
	// table. A verified overlap is mandatory because that table omits the code.
	if len(s.Points) > 0 && s.Points[len(s.Points)-1].Date < time.Now().In(Shanghai).Format(time.DateOnly) {
		recent, e := c.get(ctx, "https://api.fund.eastmoney.com/f10/lsjz?fundCode="+key[1:]+"&pageIndex=1&pageSize=20", "https://fundf10.eastmoney.com/")
		if e == nil && extendFund(&s, recent) {
			return s, nil
		}
	}
	return s, err
}

func extendFund(s *Series, payload []byte) bool {
	var resp struct {
		ErrCode int
		Data    struct {
			LSJZList []struct {
				FSRQ, DWJZ, JZZZL, FHFCZ, FHSP string
			}
		}
	}
	if len(s.Points) == 0 || json.Unmarshal(payload, &resp) != nil || resp.ErrCode != 0 {
		return false
	}
	last := s.Points[len(s.Points)-1]
	var more []Point
	matched := false
	for _, r := range resp.Data.LSJZList {
		if r.FSRQ < last.Date {
			continue
		}
		if !validDay(r.FSRQ) {
			return false
		}
		n, err := strconv.ParseFloat(r.DWJZ, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return false
		}
		p := Point{Date: r.FSRQ, Price: n}
		if s.Kind == "money" {
			if math.Abs(n) > 1000 {
				return false
			}
			p.Income = n
			p.Price = 1
		} else {
			if !validPrice(n) {
				return false
			}
			p.Event = strings.TrimSpace(r.FHSP)
			if p.Event == "" && number(r.FHFCZ) > 0 {
				p.Event = "分红 " + r.FHFCZ
			}
			if p.Event != "" {
				if v, e := strconv.ParseFloat(r.JZZZL, 64); e == nil && v > -100 && v < 1000 {
					v /= 100
					p.Return = &v
				}
			}
		}
		if p.Date == last.Date {
			if math.Abs(p.Price-last.Price) > 0.0000001 || math.Abs(p.Income-last.Income) > 0.0000001 {
				return false
			}
			matched = true
			continue
		}
		more = append(more, p)
	}
	if !matched || len(more) == 0 {
		return false
	}
	s.Points = merge(s.Points, more)
	s.Source = "天天基金 · 净值明细补齐"
	s.Warning = ""
	return true
}

func parseFundQuotes(b []byte, codes []string) map[string]Quote {
	out := map[string]Quote{}
	var resp struct {
		Success bool
		Data    []struct {
			FCODE, GZTIME, PDATE string
			GSZ, NAV, GSZZL      json.RawMessage
		}
	}
	if json.Unmarshal(b, &resp) != nil || !resp.Success {
		return out
	}
	for _, row := range resp.Data {
		if !slices.Contains(codes, row.FCODE) || len(row.GZTIME) < 16 || !validDay(row.GZTIME[:10]) || !validDay(row.PDATE) {
			continue
		}
		if _, e := time.Parse("2006-01-02 15:04", row.GZTIME[:16]); e != nil {
			continue
		}
		p, prev := number(string(row.GSZ)), number(string(row.NAV))
		if !validPrice(p) && len(row.GSZZL) > 0 && string(row.GSZZL) != "null" {
			if r, e := strconv.ParseFloat(strings.Trim(string(row.GSZZL), "\""), 64); e == nil {
				p = prev * (1 + r/100)
			}
		}
		if !validPrice(p) || !validPrice(prev) || row.PDATE >= row.GZTIME[:10] {
			continue
		}
		out["f"+row.FCODE] = Quote{Date: row.GZTIME[:10], Time: row.GZTIME[11:16], Price: p, Prev: prev, NavDate: row.PDATE, Source: "天天基金估算"}
	}
	return out
}
func (c *Client) fundQuotes(ctx context.Context, codes []string) map[string]Quote {
	if len(codes) == 0 {
		return map[string]Quote{}
	}
	q := url.Values{"FCODES": {strings.Join(codes, ",")}, "FIELDS": {"FCODE,SHORTNAME,GSZZL,GZTIME,GSZ,NAV,PDATE"}}
	b, _ := c.get(ctx, "https://fundcomapi.tiantianfunds.com/mm/newCore/FundValuationLast?"+q.Encode(), east)
	return parseFundQuotes(b, codes)
}

// Sina's intraday estimate is a separate series. Never splice it into the published NAV.
func (c *Client) fundMinutes(ctx context.Context, code string) (Intraday, error) {
	b, e := c.get(ctx, "https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/FdFundService.getEstimateNetworthPic?symbol="+code, "https://finance.sina.com.cn/")
	if e != nil {
		return Intraday{}, e
	}
	return parseFundMinutes(b, code)
}

func parseFundMinutes(b []byte, code string) (Intraday, error) {
	out := Intraday{Source: "新浪基金分时估算", Points: []Minute{}}
	var resp struct {
		Result struct {
			Data struct {
				WorthDate string `json:"worth_date"`
				Networth  []struct {
					Symbol, Min_time, Pre_date string
					Pre_nav, Pre_nav2          json.RawMessage
				}
			}
		}
	}
	if json.Unmarshal(b, &resp) != nil {
		return out, errEmpty
	}
	data := resp.Result.Data
	if len(data.Networth) == 0 {
		if d, err := time.Parse("20060102", data.WorthDate); err == nil && validDay(d.Format(time.DateOnly)) {
			// Some funds publish a NAV but never provide an intraday estimate.
			return out, nil
		}
	}
	prices := map[string]float64{}
	for _, v := range data.Networth {
		if v.Symbol != code || len(v.Min_time) < 5 || !validDay(v.Pre_date) || v.Pre_date < out.Date {
			continue
		}
		t := v.Min_time[:5]
		if _, err := time.Parse("15:04", t); err != nil {
			continue
		}
		p := number(string(v.Pre_nav2))
		if !validPrice(p) {
			p = number(string(v.Pre_nav))
		}
		if validPrice(p) {
			if v.Pre_date > out.Date {
				clear(prices)
				out.Date = v.Pre_date
			}
			prices[t] = p
		}
	}
	if len(prices) == 0 {
		return out, errEmpty
	}
	times := make([]string, 0, len(prices))
	for t := range prices {
		times = append(times, t)
	}
	slices.Sort(times)
	for _, t := range times {
		out.Points = append(out.Points, Minute{t, prices[t]})
	}
	return out, nil
}
