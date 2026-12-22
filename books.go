package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"

	"sishi/internal/disk"
)

const bookHeader = "X-Sishi-Book"

var bookID = regexp.MustCompile("^[0-9a-f]{32}$")

// The original book stays at the data root. Each additional book gets its
// own optimistic writes, mutex and backup rotation. Names never become paths.
func (a *app) bookStore(id string) *disk.Store {
	if id == "" {
		return a.store
	}
	if !bookID.MatchString(id) {
		return nil
	}
	dir := filepath.Join(a.store.Dir, "books", id)
	if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
		return nil
	}
	store, _ := a.books.LoadOrStore(id, &disk.Store{Dir: dir})
	return store.(*disk.Store)
}

func (a *app) listBooks(w http.ResponseWriter, _ *http.Request) {
	entries, err := os.ReadDir(filepath.Join(a.store.Dir, "books"))
	if err != nil && !os.IsNotExist(err) {
		fail(w, 500, "无法读取账本列表")
		return
	}
	ids := []string{""}
	for _, entry := range entries {
		if entry.IsDir() && bookID.MatchString(entry.Name()) {
			ids = append(ids, entry.Name())
		}
	}
	type summary struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Base string `json:"base"`
	}
	list := []summary{}
	for _, id := range ids {
		store := a.bookStore(id)
		if store == nil {
			continue
		}
		snap, err := store.Load()
		if snap.Version == "empty" {
			continue
		}
		item := summary{}
		if err != nil || json.Unmarshal(snap.Book, &item) != nil {
			item.Name = "无法读取的账本"
		}
		item.ID = id
		list = append(list, item)
	}
	respond(w, 200, list)
}

func (a *app) createBook(w http.ResponseWriter, r *http.Request) {
	var input disk.Snapshot
	if decode(r, &input) != nil {
		fail(w, 400, "账本请求格式无效")
		return
	}
	var random [16]byte
	rand.Read(random[:])
	id := hex.EncodeToString(random[:])
	store := &disk.Store{Dir: filepath.Join(a.store.Dir, "books", id)}
	input.Version = "empty"
	if _, err := store.Save(input, false); err != nil {
		if errors.Is(err, disk.ErrDamaged) {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, "无法创建账本，请检查可用空间和写入权限")
		return
	}
	respond(w, 200, map[string]string{"id": id})
}
