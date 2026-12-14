package workbook

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"sishi/internal/market"
)

type Group struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Target float64 `json:"target"`
}
type Holding struct {
	ID       string  `json:"id"`
	Key      string  `json:"key"`
	Name     string  `json:"name"`
	Group    string  `json:"group"`
	Kind     string  `json:"kind"`
	Weight   float64 `json:"weight"`
	Step     float64 `json:"step"`
	Min      float64 `json:"min"`
	Qty      float64 `json:"qty"`
	Price    float64 `json:"price"`
	Basis    float64 `json:"basis"`
	Opening  float64 `json:"opening"`
	Inferred bool    `json:"inferred"`
	Pending  bool    `json:"pending"`
	Matches  int     `json:"matches"`
}
type Snapshot struct {
	Date    string     `json:"d"`
	Values  [4]float64 `json:"v"`
	Bases   [4]float64 `json:"b"`
	Total   float64    `json:"total"`
	Capital float64    `json:"capital"`
}
type Book struct {
	Schema    int        `json:"schema"`
	Name      string     `json:"name"`
	Base      string     `json:"base"`
	Threshold float64    `json:"threshold"`
	RF        float64    `json:"rf"`
	Groups    []Group    `json:"groups"`
	CashGroup string     `json:"cashGroup"`
	Cash      float64    `json:"cash"`
	Assets    []Holding  `json:"assets"`
	Archive   []Snapshot `json:"archive"`
	Events    []any      `json:"events"`
	Plans     []any      `json:"plans"`
	Prices    []any      `json:"prices"`
}

func Parse(data []byte) (Book, error) {
	b := Book{Schema: 1, Name: "永久投资组合", CashGroup: "cash", Events: []any{}, Plans: []any{}, Prices: []any{}}
	a, e := open(data)
	if e != nil {
		return b, e
	}
	dash, rows, strs, e := a.load()
	if e != nil {
		return b, e
	}
	if len(rows) < 2 || dash["A1"] != "类别" || dash["C1"] != "代码" || !strings.Contains(dash["D1"], "市值") || !strings.Contains(dash["H1"], "本金") {
		return b, errors.New("请使用原永久投资组合模板，Dashboard 缺少必要的列")
	}
	head := cells(rows[:1], strs)
	if head["A1"] != "日期" || head["F1"] != "总资产" || head["K1"] != "总本金" {
		return b, errors.New("History 表头不匹配，请核对日期、市值和本金")
	}
	b.Threshold, e = dash.num("K2")
	if e != nil || b.Threshold < 0 || b.Threshold > 1 {
		return b, errors.New("Dashboard K2 的阈值无效")
	}
	totalWeight := 0.0
	seen := map[string]bool{}
	for i, id := range []string{"equity", "bond", "gold", "cash"} {
		n := strconv.Itoa(i + 2)
		name := dash["A"+n]
		code := dash["C"+n]
		if name == "" || !strings.Contains(head[string(rune('B'+i))+"1"], name) || !strings.Contains(head[string(rune('G'+i))+"1"], name) {
			return b, fmt.Errorf("第 %d 类与历史列顺序不一致", i+1)
		}
		if len(code) < 6 {
			if v, err := strconv.Atoi(code); err == nil {
				code = fmt.Sprintf("%06d", v)
			}
		}
		key := "f" + code
		if !market.ValidKey(key) || seen[key] {
			return b, fmt.Errorf("Dashboard C%s 的代码无效或重复", n)
		}
		seen[key] = true
		target, e := dash.num([]string{"J4", "J5", "K4", "K5"}[i])
		if e != nil || target < 0 || target > 1 {
			return b, errors.New("目标比例无效")
		}
		totalWeight += target
		b.Groups = append(b.Groups, Group{id, name, target})
		value, err := dash.num("D" + n)
		if err != nil || value < 0 {
			return b, fmt.Errorf("Dashboard D%s 市值无效", n)
		}
		basis, err := dash.num("H" + n)
		if err != nil {
			return b, err
		}
		b.Assets = append(b.Assets, Holding{ID: "opening-" + id, Key: key, Name: dash["B"+n], Group: id, Kind: "fund", Min: 1, Step: 0.01, Weight: 1, Basis: basis, Opening: value, Pending: true, Inferred: true})
	}
	if math.Abs(totalWeight-1) > 1e-8 {
		return b, errors.New("目标比例之和必须为 100%")
	}
	today := time.Now().In(market.Shanghai).Format(time.DateOnly)
	for _, rec := range rows[1:] {
		n := strconv.Itoa(rec.Index)
		line := cells([]row{rec}, strs)
		if line["A"+n] == "" && line["B"+n] == "" && line["F"+n] == "" {
			continue
		}
		d, e := date(line["A"+n])
		if e != nil || d <= b.Base || d > today {
			return b, fmt.Errorf("History A%s 日期重复、倒序或无效", n)
		}
		p := Snapshot{Date: d}
		v, cap := 0.0, 0.0
		for i := 0; i < 4; i++ {
			p.Values[i], e = line.num(string(rune('B'+i)) + n)
			if e != nil || p.Values[i] < 0 {
				return b, fmt.Errorf("History 第 %s 行市值无效", n)
			}
			p.Bases[i], e = line.num(string(rune('G'+i)) + n)
			if e != nil {
				return b, e
			}
			v += p.Values[i]
			cap += p.Bases[i]
		}
		p.Total, e = line.num("F" + n)
		if e != nil {
			return b, e
		}
		p.Capital, e = line.num("K" + n)
		if e != nil {
			return b, e
		}
		if math.Abs(p.Total-v) > .010001 || math.Abs(p.Capital-cap) > .010001 {
			return b, fmt.Errorf("History 第 %s 行分项与总计不符", n)
		}
		b.Archive = append(b.Archive, p)
		b.Base = d
	}
	if len(b.Archive) == 0 {
		return b, errors.New("未找到可迁移的历史记录")
	}
	last := b.Archive[len(b.Archive)-1]
	for i, h := range b.Assets {
		if math.Abs(last.Values[i]-h.Opening) > .010001 || math.Abs(last.Bases[i]-h.Basis) > .010001 {
			return b, errors.New("Dashboard 与 History 最后一条记录不一致，请先归档最新持仓再导入")
		}
	}
	return b, nil
}

// Infer never substitutes the latest price for a missing historical price.
func (b *Book) Infer(ctx context.Context, c *market.Client) {
	var wg sync.WaitGroup
	for i := range b.Assets {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			h := &b.Assets[i]
			s, e := c.SeriesFor(ctx, h.Key, "auto")
			if e != nil {
				return
			}
			h.Name = s.Name
			h.Kind = s.Kind
			h.Min = s.Min
			if h.Kind == "money" {
				h.Qty = h.Opening
				h.Price = 1
				h.Pending = false
				return
			}
			lookup := map[string]float64{}
			for _, p := range s.Points {
				lookup[p.Date] = p.Price
			}
			if price := lookup[b.Base]; price > 0 {
				h.Price = price
				h.Qty = math.Round(h.Opening/price*100) / 100
				h.Pending = false
				for j := len(b.Archive) - 1; j >= max(0, len(b.Archive)-10); j-- {
					snap := b.Archive[j]
					if p := lookup[snap.Date]; p > 0 && math.Abs(snap.Values[i]-h.Qty*p) < 0.015 {
						h.Matches++
					}
				}
			}
		}(i)
	}
	wg.Wait()
}
