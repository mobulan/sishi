package workbook

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"os"
	"sishi/internal/market"
	"testing"
)

func sample(t *testing.T, total int) []byte {
	t.Helper()
	r := func(k, v string) string { return fmt.Sprintf(`<c r="%s"><v>%s</v></c>`, k, v) }
	cell := func(n int, content string) string { return fmt.Sprintf(`<row r="%d">%s</row>`, n, content) }
	sheet := func(s string) string { return "<worksheet><sheetData>" + s + "</sheetData></worksheet>" }
	dash := cell(1, r("A1", "类别")+r("C1", "代码")+r("D1", "当前持仓市值")+r("H1", "本金金额"))
	header := r("A1", "日期") + r("F1", "总资产") + r("K1", "总本金")
	hist := r("A2", "45292") + r("F2", fmt.Sprint(total)) + r("K2", "40")
	for i, g := range []string{"股票", "债券", "黄金", "现金"} {
		n := fmt.Sprint(i + 2)
		line := r("A"+n, g) + r("B"+n, g) + r("C"+n, n) + r("D"+n, "10") + r("H"+n, "10")
		if i == 0 {
			line += r("K2", "0.09")
		}
		if i >= 2 {
			line += r("J"+n, "0.25") + r("K"+n, "0.25")
		}
		dash += cell(i+2, line)
		for _, k := range []string{string(rune('B' + i)), string(rune('G' + i))} {
			header += r(k+"1", g)
			hist += r(k+"2", "10")
		}
	}
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	files := map[string]string{
		"xl/workbook.xml":            `<workbook><sheets><sheet name="Dashboard" id="x"/><sheet name="History" id="y"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="x" Target="worksheets/s1.xml"/><Relationship Id="y" Target="worksheets/s2.xml"/></Relationships>`,
		"xl/worksheets/s1.xml":       sheet(dash), "xl/worksheets/s2.xml": sheet(cell(1, header) + cell(2, hist)),
	}
	for name, content := range files {
		f, _ := z.Create(name)
		_, _ = f.Write([]byte(content))
	}
	_ = z.Close()
	return buf.Bytes()
}
func TestParse(t *testing.T) {
	b, e := Parse(sample(t, 40))
	if e != nil || b.Base != "2024-01-01" || b.Assets[0].Key != "f000002" {
		t.Fatal(b, e)
	}
	if _, e := Parse(sample(t, 41)); e == nil {
		t.Fatal("accepted mismatched totals")
	}
	if _, e := Parse([]byte("wrong")); e == nil {
		t.Fatal("bad zip")
	}
}
func TestPrivateSheet(t *testing.T) {
	p := os.Getenv("SISHI_WORKBOOK")
	if p == "" {
		t.Skip("optional local read-only reconciliation")
	}
	raw, e := os.ReadFile(p)
	if e != nil {
		t.Fatal(e)
	}
	b, e := Parse(raw)
	if e != nil {
		t.Fatal(e)
	}
	b.Infer(context.Background(), market.New(t.TempDir()))
	t.Log("snapshot count", len(b.Archive), "latest", b.Base)
	for _, h := range b.Assets {
		t.Log(h.Group, h.Kind, "matching snapshots of last ten", h.Matches)
		if h.Pending || h.Qty == 0 {
			t.Error(h.Group, "missing price")
		}
	}
}
