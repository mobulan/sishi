package market

import (
	"context"
	"encoding/json"
	"os"
	"sishi/internal/disk"
	"testing"
)

func TestFund(t *testing.T) {
	s, e := parseFund([]byte(`var ishb=false;var fS_name = "样本";var fS_code = "000001";var fund_minsg="10"; var Data_netWorthTrend = [{"x":1730736000000,"y":1},{"x":1730995200000,"y":0.95,"equityReturn":0.2,"unitMoney":"分红"}];`), "f000001")
	if e != nil || s.Points[0].Date != "2024-11-05" || s.Min != 10 || *s.Points[1].Return != 0.002 {
		t.Fatal(s, e)
	}
	m, e := parseFund([]byte(`var fS_name="货币";var fS_code="000002";var ishb=true;var Data_millionCopiesIncome=[[1730736000000,0.36],[1730995200000,0]];`), "f000002")
	if e != nil || m.Kind != "money" || m.Points[0].Price != 1 || m.Points[0].Income != 0.36 || len(m.Points) != 2 {
		t.Fatal(m, e)
	}
	for _, bad := range []string{`<html>not found</html>`, `var fS_code="000002";var fS_name="测试";var Data_netWorthTrend=alert(1);`} {
		if _, e := parseFund([]byte(bad), "f000002"); e == nil {
			t.Fatal("accepted invalid content")
		}
	}
}
func TestQuotes(t *testing.T) {
	b := []byte(`{"success":true,"data":[{"FCODE":"000001","GSZ":"1.234","NAV":1.2,"PDATE":"2024-01-18","GZTIME":"2024-01-19 12:20"},{"FCODE":"000002","GSZ":null,"NAV":0.39,"GZTIME":null}]}`)
	m := parseFundQuotes(b, []string{"000001", "000002"})
	if len(m) != 1 || m["f000001"].Time != "12:20" || m["f000001"].Price != 1.234 {
		t.Fatal(m)
	}
	if ValidKey("../a.json") || ValidKey("f0022111") || ValidKey("sz111111/") {
		t.Fatal("unsafe key")
	}
}
func TestFallback(t *testing.T) {
	c := New(t.TempDir())
	old := Series{Item: Item{Key: "f000001", Name: "样本", Kind: "fund"}, Points: []Point{{Date: "2024-01-01", Price: 2}}}
	b, _ := json.Marshal(old)
	if err := disk.Replace(c.path(old.Key), b); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s, e := c.SeriesFor(ctx, "f000001", "refresh")
	if e != nil || s.Warning == "" || s.Points[0].Price != 2 {
		t.Fatal(s, e)
	}
}
func TestPriceIndices(t *testing.T) {
	for _, k := range []string{"sh000300", "sh000905", "sh000016"} {
		if historyType(k) != "index" || securityType(k) != "" {
			t.Fatalf("tradable index %s", k)
		}
	}
	if historyType("sh000321") != "" || historyType("sz000300") != "stock" {
		t.Fatal("unexpected cross-market match")
	}
}

func TestLive(t *testing.T) {
	if os.Getenv("SISHI_LIVE") != "1" {
		t.Skip("set SISHI_LIVE=1 for public network tests")
	}
	c := New(t.TempDir())
	ctx := context.Background()
	keys := []string{"f161725", "f000198", "sh510300", "sz000001"}
	for _, key := range keys {
		s, e := c.SeriesFor(ctx, key, "auto")
		if e != nil || len(s.Points) < 50 {
			t.Errorf("%s history %v", key, e)
			continue
		}
		adjusted := 0
		for _, p := range s.Points {
			if p.Adjusted > 0 {
				adjusted++
			}
		}
		t.Log(key, s.Name, s.Kind, len(s.Points), s.Points[len(s.Points)-1].Date, s.Warning, "adjusted", adjusted)
		if key[0] != 'f' && adjusted*100 < len(s.Points)*98 {
			t.Error(key, "unexpected truncation of adjusted series")
		}
		hits, e := c.Search(ctx, key[len(key)-6:])
		if e != nil || len(hits) == 0 {
			t.Error(key, "search", e)
		}
	}
	for _, k := range []string{"sh000300", "sh000905", "sh000016"} {
		s, err := c.SeriesFor(ctx, k, "refresh")
		if err != nil || len(s.Points) < 50 || s.Kind != "index" || s.Warning != "" || s.Points[0].Adjusted != 0 {
			t.Error(k, "index history", err)
		} else {
			t.Log(k, s.Name, len(s.Points), s.Points[len(s.Points)-1].Date)
		}
	}
	t.Log("quotes", c.Quotes(ctx, keys))
	for _, k := range []string{"sh510300", "f161725"} {
		mins, e := c.Minutes(ctx, k)
		t.Log("minute", k, len(mins.Points), mins.Date, e)
	}
}

func TestPublishedSupplement(t *testing.T) {
	s := Series{Item: Item{Kind: "fund"}, Points: []Point{{Date: "2024-01-02", Price: 1.2}}}
	n := []byte(`{"ErrCode":0,"Data":{"LSJZList":[{"FSRQ":"2024-01-03","DWJZ":"1.1500","JZZZL":"0.21","FHSP":"分红"},{"FSRQ":"2024-01-02","DWJZ":"1.2000"}]}}`)
	if !extendFund(&s, n) || len(s.Points) != 2 || s.Points[1].Price != 1.15 || s.Points[1].Return == nil || *s.Points[1].Return != 0.0021 {
		t.Fatal(s)
	}
	if extendFund(&s, n) {
		t.Fatal("a repeated fetch must be idempotent")
	}
	s = Series{Item: Item{Kind: "money"}, Points: []Point{{Date: "2024-01-02", Price: 1, Income: 0.2}}}
	if extendFund(&s, n) || len(s.Points) != 1 {
		t.Fatal("must reject an unmatched overlap")
	}
	n = []byte(`{"ErrCode":0,"Data":{"LSJZList":[{"FSRQ":"2024-01-03","DWJZ":"0.0000"},{"FSRQ":"2024-01-02","DWJZ":"0.2000"}]}}`)
	if !extendFund(&s, n) || s.Points[1].Price != 1 || s.Points[1].Income != 0 {
		t.Fatal(s)
	}
}

func TestFundMinutes(t *testing.T) {
	raw := []byte(`{"result":{"data":{"worth_date":"20240101","networth":null}}}`)
	none, err := parseFundMinutes(raw, "000001")
	if err != nil || none.Points == nil || len(none.Points) > 0 || none.Date != "" {
		t.Fatal(none, err)
	}
	if _, err := parseFundMinutes([]byte(`{}`), "000001"); err == nil {
		t.Fatal("missing payload")
	}
	raw = []byte(`{"result":{"data":{"networth":[
  {"symbol":"000001","pre_date":"2024-01-03","min_time":"10:00","pre_nav":1.1},
  {"symbol":"000001","pre_date":"2024-01-02","min_time":"15:00","pre_nav":8},
  {"symbol":"000001","pre_date":"2024-01-03","min_time":"09:30","pre_nav":1,"pre_nav2":0},
  {"symbol":"000002","pre_date":"2024-01-03","min_time":"10:30","pre_nav":9}
 ]}}}`)
	out, err := parseFundMinutes(raw, "000001")
	if err != nil || out.Date != "2024-01-03" || len(out.Points) != 2 || out.Points[0].Price != 1 || out.Points[1].Time != "10:00" {
		t.Fatal(out, err)
	}
}
