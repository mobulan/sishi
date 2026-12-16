// Package market normalizes public market data. It never receives the user's ledger.
package market

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"sishi/internal/disk"
)

var Shanghai = time.FixedZone("CST", 8*3600)
var keyPattern = regexp.MustCompile("^(f|sh|sz)[0-9]{6}$")

func ValidKey(key string) bool { return keyPattern.MatchString(key) }
func validDay(s string) bool {
	_, err := time.Parse(time.DateOnly, s)
	return err == nil && s >= "1980-01-01" && s <= time.Now().In(Shanghai).Format(time.DateOnly)
}
func validPrice(p float64) bool { return p > 0 && p < 1e8 }
func stamp() string             { return time.Now().In(Shanghai).Format(time.RFC3339) }

var errEmpty = errors.New("未取得有效行情")

// ErrCacheMiss is expected on a fresh installation. No upstream request was made.
var ErrCacheMiss = errors.New("暂无缓存")

type Item struct {
	Key      string  `json:"key"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"` // fund, money, etf, stock
	Category string  `json:"category,omitempty"`
	Min      float64 `json:"min,omitempty"`
}
type Point struct {
	Date     string   `json:"d"`
	Price    float64  `json:"p"`
	Income   float64  `json:"i,omitempty"` // money fund income per 10000
	Adjusted float64  `json:"a,omitempty"` // analysis only, never used to mark actual shares
	Event    string   `json:"e,omitempty"`
	Return   *float64 `json:"r,omitempty"` // published return on distribution/split days
}
type Series struct {
	Item
	At      string  `json:"at"`
	Source  string  `json:"source"`
	Points  []Point `json:"points"`
	Warning string  `json:"warning,omitempty"`
}
type Quote struct {
	Date    string  `json:"d"`
	Time    string  `json:"t"`
	Price   float64 `json:"p"`
	Prev    float64 `json:"prev"`
	NavDate string  `json:"navDate,omitempty"`
	Source  string  `json:"source"`
}
type Minute struct {
	Time  string  `json:"t"`
	Price float64 `json:"p"`
}
type Intraday struct {
	Date   string   `json:"d"`
	Source string   `json:"source"`
	Points []Minute `json:"points"`
}
type Client struct {
	dir   string
	http  *http.Client
	locks [31]sync.Mutex
	slots chan struct{}
}

func New(dir string) *Client {
	return &Client{dir: dir, http: &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, slots: make(chan struct{}, 6)}
}
func (c *Client) get(ctx context.Context, address, referer string) ([]byte, error) {
	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	req, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36")
	req.Header.Set("Accept", "application/json, text/plain, */*")
	req.Header.Set("Referer", referer)
	res, err := c.http.Do(req)
	if err != nil {
		return nil, errors.New("行情源连接失败，请检查网络")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("行情源响应 %d", res.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, 12<<20+1))
	if err != nil || len(b) > 12<<20 {
		return nil, errors.New("行情响应异常")
	}
	return b, nil
}
func (c *Client) path(key string) string { return filepath.Join(c.dir, key+".json") }
func (c *Client) Cached(key string) (s Series) {
	if !ValidKey(key) {
		return
	}
	b, e := os.ReadFile(c.path(key))
	if e != nil || json.Unmarshal(b, &s) != nil || s.Key != key {
		return Series{}
	}
	return s
}
func (c *Client) lock(key string) *sync.Mutex {
	n := 0
	for _, ch := range key {
		n = (n*23 + int(ch)) % len(c.locks)
	}
	return &c.locks[n]
}

// SeriesFor serves a previous complete cache on errors, including when offline for months.
func (c *Client) SeriesFor(ctx context.Context, key, mode string) (Series, error) {
	if !ValidKey(key) {
		return Series{}, errors.New("行情代码格式无效")
	}
	lock := c.lock(key)
	lock.Lock()
	defer lock.Unlock()
	old := c.Cached(key)
	if mode == "cache" {
		if len(old.Points) == 0 {
			return old, ErrCacheMiss
		}
		return old, nil
	}
	last, _ := time.Parse(time.RFC3339, old.At)
	if len(old.Points) > 0 && time.Since(last) >= 0 && (time.Since(last) < 15*time.Second || (mode != "refresh" && time.Since(last) < 20*time.Minute)) {
		return old, nil
	}
	var s Series
	var err error
	if strings.HasPrefix(key, "f") {
		s, err = c.fund(ctx, key, old)
	} else {
		s, err = c.exchange(ctx, key, old)
	}
	if err == nil && len(s.Points) > 0 && len(old.Points) > 0 {
		if s.Kind != old.Kind || s.Points[len(s.Points)-1].Date < old.Points[len(old.Points)-1].Date {
			err = errors.New("行情类型变化或行情日期倒退")
		} else {
			s.Points = merge(old.Points, s.Points)
		}
	}
	if err != nil || len(s.Points) == 0 {
		if err == nil {
			err = errEmpty
		}
		if len(old.Points) > 0 {
			old.Warning = err.Error() + "，沿用缓存"
			return old, nil
		}
		return Series{}, err
	}
	s.At = stamp()
	if b, e := json.Marshal(s); e != nil || disk.Replace(c.path(key), b) != nil {
		s.Warning = "行情可用，但未能写入本地缓存"
	}
	return s, nil
}
func merge(a, b []Point) []Point {
	m := make(map[string]Point, len(a)+len(b))
	for _, p := range a {
		m[p.Date] = p
	}
	for _, p := range b {
		m[p.Date] = p
	}
	out := make([]Point, 0, len(m))
	for _, p := range m {
		out = append(out, p)
	}
	slices.SortFunc(out, func(a, b Point) int { return strings.Compare(a.Date, b.Date) })
	return out
}
func (c *Client) Search(ctx context.Context, q string) ([]Item, error) {
	q = strings.TrimSpace(q)
	if q == "" || len([]rune(q)) > 40 {
		return nil, errors.New("请输入基金或证券代码、名称")
	}
	ch := make(chan []Item, 1)
	go func() { ch <- c.findFunds(ctx, q) }()
	securities := c.findSecurities(ctx, q)
	funds := <-ch
	exact := func(i Item) bool { return strings.HasSuffix(i.Key, q) && len(q) == 6 }
	if len(funds) == 0 && ValidKey("f"+q) {
		if s, e := c.SeriesFor(ctx, "f"+q, "auto"); e == nil {
			funds = []Item{s.Item}
		}
	}
	if len(securities) == 0 && (ValidKey("sh"+q) || ValidKey(q) && !strings.HasPrefix(q, "f")) {
		key := q
		if len(key) == 6 {
			key = "sz" + q
			if strings.HasPrefix(q, "5") || strings.HasPrefix(q, "6") {
				key = "sh" + q
			}
		}
		if item, ok := c.securityItem(ctx, key); ok {
			securities = []Item{item}
		}
	}
	// Prefer the traded share for a listed ETF, keeping a distinct fund NAV result.
	items := append(funds, securities...)
	slices.SortStableFunc(items, func(a, b Item) int {
		rank := func(i Item) int {
			if !exact(i) {
				return 2
			}
			if i.Kind == "etf" {
				return 0
			}
			return 1
		}
		return rank(a) - rank(b)
	})
	if items == nil {
		items = []Item{}
	}
	return items, nil
}
func (c *Client) Quotes(ctx context.Context, keys []string) map[string]Quote {
	var f, x []string
	for _, k := range keys {
		if !ValidKey(k) {
			continue
		}
		if strings.HasPrefix(k, "f") {
			f = append(f, k[1:])
		} else {
			x = append(x, k)
		}
	}
	ch := make(chan map[string]Quote, 1)
	go func() { ch <- c.fundQuotes(ctx, f) }()
	out := c.securityQuotes(ctx, x)
	for k, q := range <-ch {
		out[k] = q
	}
	return out
}
func (c *Client) Minutes(ctx context.Context, key string) (Intraday, error) {
	if !ValidKey(key) {
		return Intraday{}, errEmpty
	}
	if key[0] == 'f' {
		return c.fundMinutes(ctx, key[1:])
	}
	return c.exchangeMinutes(ctx, key)
}
