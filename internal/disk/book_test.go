package disk

import (
	"errors"
	"fmt"
	"os"
	"testing"
)

func testBook(n int) []byte {
	return []byte(fmt.Sprintf(`{"schema":1,"name":"sample%d","base":"2024-01-01","groups":[{}],"cashGroup":"cash","assets":[],"events":[],"prices":[],"archive":[],"plans":[]}`, n))
}
func TestBook(t *testing.T) {
	s := Store{Dir: t.TempDir()}
	v, e := s.Load()
	if e != nil || v.Version != "empty" {
		t.Fatal(v, e)
	}
	for i := 0; i < 34; i++ {
		v, e = s.Save(Snapshot{Version: v.Version, Book: testBook(i)}, false)
		if e != nil {
			t.Fatal(i, e)
		}
	}
	names := s.List()
	if len(names) != 30 {
		t.Fatal("backup count", len(names))
	}
	prev, e := s.Previous(names[0])
	if e != nil || string(prev) != string(testBook(32)) {
		t.Fatal("lost previous", e)
	}
	if _, e = s.Previous("../book.json"); e == nil {
		t.Fatal("bad backup name")
	}
	if _, e = s.Save(Snapshot{"empty", testBook(5)}, false); !errors.Is(e, ErrConflict) {
		t.Fatal(e)
	}
	if _, e = s.Save(Snapshot{v.Version, []byte("null")}, false); !errors.Is(e, ErrDamaged) {
		t.Fatal(e)
	}
	if err := os.WriteFile(s.path(), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	v, e = s.Load()
	if !errors.Is(e, ErrDamaged) {
		t.Fatal("broken book not detected")
	}
	if _, e = s.Save(Snapshot{v.Version, prev}, false); !errors.Is(e, ErrDamaged) {
		t.Fatal("overwrote damaged file")
	}
	if _, e = s.Save(Snapshot{v.Version, prev}, true); e != nil {
		t.Fatal("repair", e)
	}
}
