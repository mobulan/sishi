package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSeparateBooks(t *testing.T) {
	dir := t.TempDir()
	a := newApp(dir, false)
	const host = "127.0.0.1:17683"
	h := a.handler(host, "local", time.Time{})
	call := func(path, id, body string, status int) string {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "POST"
		}
		req := httptest.NewRequest(method, "http://"+host+"/api/"+path, strings.NewReader(body))
		req.Header.Set("X-Sishi", "local")
		req.Header.Set("X-Sishi-Book", id)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s got %d: %s", path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	field := func(data, key string) string {
		var doc map[string]string
		if json.Unmarshal([]byte(data), &doc) != nil || doc[key] == "" {
			t.Fatal(data)
		}
		return doc[key]
	}
	const body = `{"version":"empty","book":{"schema":1,"name":"旧账","base":"2024-01-01","groups":[{}],"cashGroup":"cash","assets":[],"events":[],"prices":[],"plans":[],"archive":[]}}`
	v := field(call("book", "", body, http.StatusOK), "version")
	second := strings.Replace(body, "旧账", "新账", 1)
	id := field(call("books", "", second, 200), "id")
	call("book", id, strings.NewReplacer("empty", v, "旧账", "错误").Replace(body), 409)
	// A paired client always sees the selected book, even without a selector.
	req := httptest.NewRequest("GET", "http://"+host+"/api/book", nil)
	req.Header.Set("X-Sishi", "paired")
	w := httptest.NewRecorder()
	a.bookHandler(host, "paired", time.Now().Add(time.Minute), id).ServeHTTP(w, req)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "新账") {
		t.Fatal("wrong shared book", w.Body.String())
	}
	var current struct{ Version string }
	if json.Unmarshal([]byte(call("book", id, "", 200)), &current) != nil {
		t.Fatal("bad response")
	}
	call("book", id, strings.NewReplacer("empty", current.Version, "新账", "改名").Replace(second), 200)
	h = newApp(dir, false).handler(host, "local", time.Time{})
	list := call("books", "", "", 200)
	if !strings.Contains(list, "旧账") || !strings.Contains(list, "改名") || !strings.Contains(call("book", "", "", 200), "旧账") {
		t.Fatal(list)
	}
	var backups []string
	if json.Unmarshal([]byte(call("backups", id, "", 200)), &backups) != nil || len(backups) != 1 {
		t.Fatal("missing snapshot")
	}
	if !strings.Contains(call("backups?name="+backups[0], id, "", 200), "新账") {
		t.Fatal("wrong snapshot")
	}
	call("backups?name="+backups[0], "", "", 400)
	call("book", "../", "", 404)
	call("book", strings.Repeat("0", 32), body, 404)
	// Cannot delete a book while it is actively shared to a phone.
	a.share.Lock()
	a.share.srv = &http.Server{}
	a.share.book = id
	a.share.until = time.Now().Add(time.Hour)
	a.share.Unlock()
	local := a.handler(host, "local", time.Time{})
	del := func(target string, want int) {
		t.Helper()
		req := httptest.NewRequest("POST", "http://"+host+"/api/books/delete", strings.NewReader(`{"id":"`+target+`"}`))
		req.Header.Set("X-Sishi", "local")
		w := httptest.NewRecorder()
		local.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("delete %q got %d: %s", target, w.Code, w.Body.String())
		}
	}
	del(id, 409)
	a.share.close()
	del(id, 200)
	del(id, 404)
	// At least one book must remain.
	del("", 400)
	// Deleting the initial root book works once another book exists, preserving sibling books.
	id2 := field(call("books", "", second, 200), "id")
	del("", 200)
	list = call("books", "", "", 200)
	if strings.Contains(list, "旧账") || !strings.Contains(list, id2) {
		t.Fatal("unexpected books after root delete:", list)
	}
}
