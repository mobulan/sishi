// Package workbook reads the known Dashboard/History template without invoking Excel or VBA.
package workbook

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"strconv"
	"strings"
	"time"
)

type rich struct {
	T    string `xml:"t"`
	Runs []struct {
		T string `xml:"t"`
	} `xml:"r"`
}

func (v rich) text() string {
	var s strings.Builder
	s.WriteString(v.T)
	for _, r := range v.Runs {
		s.WriteString(r.T)
	}
	return s.String()
}

type cell struct {
	Ref    string `xml:"r,attr"`
	Kind   string `xml:"t,attr"`
	Val    string `xml:"v"`
	Inline rich   `xml:"is"`
}
type row struct {
	Index int    `xml:"r,attr"`
	Cells []cell `xml:"c"`
}
type sheet map[string]string
type archive map[string]*zip.File

const MaxFile = 12 << 20

func open(data []byte) (archive, error) {
	if len(data) > MaxFile {
		return nil, errors.New("工作簿超过 12 MB")
	}
	z, e := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if e != nil {
		return nil, errors.New("请使用未加密的 .xlsm 或 .xlsx 文件")
	}
	a := archive{}
	var size uint64
	for _, f := range z.File {
		if f.UncompressedSize64 > 32<<20 || len(z.File) > 4096 {
			return nil, errors.New("工作簿尺寸异常")
		}
		size += f.UncompressedSize64
		if size > 72<<20 {
			return nil, errors.New("工作簿解压后过大")
		}
		a[f.Name] = f
	}
	return a, nil
}
func (a archive) read(name string, dst any) error {
	f, ok := a[name]
	if !ok {
		return fmt.Errorf("工作簿缺少 %s", name)
	}
	r, e := f.Open()
	if e != nil {
		return e
	}
	defer r.Close()
	return xml.NewDecoder(io.LimitReader(r, 32<<20)).Decode(dst)
}
func (a archive) load() (sheet, []row, []string, error) {
	var wb struct {
		Date struct {
			Use1904 bool `xml:"date1904,attr"`
		} `xml:"workbookPr"`
		Sheets []struct {
			Name string `xml:"name,attr"`
			ID   string `xml:"id,attr"`
		} `xml:"sheets>sheet"`
	}
	if e := a.read("xl/workbook.xml", &wb); e != nil {
		return nil, nil, nil, e
	}
	if wb.Date.Use1904 {
		return nil, nil, nil, errors.New("请转为 1900 日期系统后导入")
	}
	var rel struct {
		Items []struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
		} `xml:"Relationship"`
	}
	if e := a.read("xl/_rels/workbook.xml.rels", &rel); e != nil {
		return nil, nil, nil, e
	}
	var strs struct {
		Items []rich `xml:"si"`
	}
	if _, has := a["xl/sharedStrings.xml"]; has {
		if e := a.read("xl/sharedStrings.xml", &strs); e != nil {
			return nil, nil, nil, e
		}
	}
	values := make([]string, len(strs.Items))
	for i, v := range strs.Items {
		values[i] = v.text()
	}
	loadSheet := func(name string) ([]row, error) {
		for _, s := range wb.Sheets {
			if s.Name != name {
				continue
			}
			for _, r := range rel.Items {
				if r.ID == s.ID {
					target := strings.TrimPrefix(r.Target, "/")
					if !strings.HasPrefix(target, "xl/") {
						target = path.Join("xl", target)
					}
					if !strings.HasPrefix(target, "xl/worksheets/") {
						return nil, errors.New("工作表路径异常")
					}
					var table struct {
						Rows []row `xml:"sheetData>row"`
					}
					if e := a.read(target, &table); e != nil {
						return nil, e
					}
					if len(table.Rows) > 20000 {
						return nil, errors.New("工作表超过 20000 行")
					}
					return table.Rows, nil
				}
			}
		}
		return nil, fmt.Errorf("需要名为 %s 的工作表", name)
	}
	dash, e := loadSheet("Dashboard")
	if e != nil {
		return nil, nil, nil, e
	}
	hist, e := loadSheet("History")
	if e != nil {
		return nil, nil, nil, e
	}
	return cells(dash, values), hist, values, nil
}
func cells(rows []row, shared []string) sheet {
	out := sheet{}
	for _, r := range rows {
		for _, c := range r.Cells {
			val := c.Val
			switch c.Kind {
			case "s":
				i, e := strconv.Atoi(c.Val)
				if e != nil || i < 0 || i >= len(shared) {
					continue
				}
				val = shared[i]
			case "inlineStr":
				val = c.Inline.text()
			case "e":
				val = ""
			}
			if v := strings.TrimSpace(val); v != "" {
				out[c.Ref] = v
			}
		}
	}
	return out
}
func (s sheet) num(key string) (float64, error) {
	n, e := strconv.ParseFloat(s[key], 64)
	if e != nil || math.IsNaN(n) || math.IsInf(n, 0) || math.Abs(n) > 1e13 {
		return 0, fmt.Errorf("%s 缺少有效数值，请在 Excel 中重算保存后重试", key)
	}
	return n, nil
}
func date(v string) (string, error) {
	if x, e := strconv.ParseFloat(v, 64); e == nil && x >= 30000 && x < 100000 {
		return time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC).AddDate(0, 0, int(x)).Format(time.DateOnly), nil
	}
	for _, format := range []string{time.DateOnly, "2006/1/2", time.RFC3339} {
		if d, e := time.Parse(format, v); e == nil {
			return d.Format(time.DateOnly), nil
		}
	}
	return "", errors.New("历史日期格式异常")
}
