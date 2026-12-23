package disk

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sync"
	"time"
)

var ErrConflict = errors.New("其他窗口已保存更新，请先重新载入，当前修改尚未保存")
var ErrDamaged = errors.New("账本格式异常，原文件已保留，请从备份恢复")
var versionName = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}-[0-9]{9}-[a-f0-9]{8}\.json$`)

type Store struct {
	Dir string
	mu  sync.Mutex
}
type Snapshot struct {
	Version string          `json:"version"`
	Book    json.RawMessage `json:"book"`
}

func Hash(b []byte) string { v := sha256.Sum256(b); return hex.EncodeToString(v[:]) }

// The client runs the accounting and cross-reference checks before each save.
// This additional shape check prevents accidental writes of empty/invalid backups.
func checkBook(b []byte) error {
	var obj struct {
		Schema                                         int
		Base, Name, CashGroup                          string
		Assets, Groups, Events, Archive, Plans, Prices []json.RawMessage
	}
	if len(b) > 16<<20 || json.Unmarshal(b, &obj) != nil || obj.Schema != 1 || len(obj.Groups) == 0 || len(obj.Groups) > 24 || obj.Name == "" || obj.CashGroup == "" ||
		obj.Events == nil || obj.Assets == nil || obj.Archive == nil || obj.Plans == nil || obj.Prices == nil || len(obj.Assets) > 150 || len(obj.Events) > 50000 {
		return ErrDamaged
	}
	if _, e := time.Parse(time.DateOnly, obj.Base); e != nil {
		return ErrDamaged
	}
	return nil
}
func (s *Store) path() string      { return filepath.Join(s.Dir, "book.json") }
func (s *Store) backupDir() string { return filepath.Join(s.Dir, "backups") }
func (s *Store) load() (Snapshot, error) {
	b, e := os.ReadFile(s.path())
	if os.IsNotExist(e) {
		return Snapshot{Version: "empty"}, nil
	}
	if e != nil {
		return Snapshot{}, e
	}
	x := Snapshot{Version: Hash(b), Book: b}
	if err := checkBook(b); err != nil {
		return Snapshot{Version: x.Version}, err
	}
	return x, nil
}
func (s *Store) Load() (Snapshot, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.load() }
func (s *Store) Save(v Snapshot, repair bool) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := checkBook(v.Book); e != nil {
		return Snapshot{}, e
	}
	old, e := s.load()
	if e != nil && (!repair || !errors.Is(e, ErrDamaged)) {
		return old, e
	}
	if v.Version != old.Version {
		return old, ErrConflict
	}
	v.Version = Hash(v.Book)
	if old.Version == v.Version {
		return old, nil
	}
	if old.Version != "empty" {
		prev := old.Book
		if e != nil {
			prev, e = os.ReadFile(s.path())
			if e != nil {
				return old, e
			}
			if e = Replace(filepath.Join(s.Dir, "damaged-"+old.Version[:12]+".bak"), prev); e != nil {
				return old, e
			}
		} else {
			name := time.Now().Format("20060102-150405.000000000")
			name = name[:15] + "-" + name[16:] + "-" + old.Version[:8] + ".json"
			if err := Replace(filepath.Join(s.backupDir(), name), prev); err != nil {
				return old, err
			}
		}
	}
	if err := Replace(s.path(), v.Book); err != nil {
		return old, err
	}
	names := s.list()
	if len(names) > 30 {
		for _, name := range names[30:] {
			_ = os.Remove(filepath.Join(s.backupDir(), name))
		}
	}
	return v, nil
}
func (s *Store) list() []string {
	files, _ := os.ReadDir(s.backupDir())
	out := []string{}
	for _, f := range files {
		if f.Type().IsRegular() && versionName.MatchString(f.Name()) {
			out = append(out, f.Name())
		}
	}
	slices.Reverse(out)
	return out
}
func (s *Store) List() []string { s.mu.Lock(); defer s.mu.Unlock(); return s.list() }
func (s *Store) Previous(name string) (json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !versionName.MatchString(name) {
		return nil, errors.New("无效的备份名称")
	}
	b, e := os.ReadFile(filepath.Join(s.backupDir(), name))
	if e != nil {
		return nil, e
	}
	return b, checkBook(b)
}
func (s *Store) Delete(removeDir bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if removeDir {
		return os.RemoveAll(s.Dir)
	}
	if err := os.Remove(s.path()); err != nil && !os.IsNotExist(err) {
		return err
	}
	if err := os.RemoveAll(s.backupDir()); err != nil {
		return err
	}
	if matches, err := filepath.Glob(filepath.Join(s.Dir, "damaged-*.bak")); err == nil {
		for _, m := range matches {
			_ = os.Remove(m)
		}
	}
	return nil
}
