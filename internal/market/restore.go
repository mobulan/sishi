package market

import (
	"encoding/json"
	"errors"
	"sishi/internal/disk"
)

// Restore fills gaps from exported prices. Existing provider data wins on overlap.
func (c *Client) Restore(s Series) error {
	if !ValidKey(s.Key) || len(s.Points) == 0 || len(s.Points) > 30000 || s.Name == "" {
		return errEmpty
	}
	if s.Key[0] == 'f' && s.Kind != "money" && s.Kind != "fund" || s.Key[0] != 'f' && (s.Kind == "" || historyType(s.Key) != s.Kind) {
		return errEmpty
	}
	var last string
	for _, p := range s.Points {
		if !validDay(p.Date) || p.Date <= last || !validPrice(p.Price) || s.Kind == "money" && (p.Price != 1 || p.Income > 1000 || p.Income < -1000) ||
			p.Adjusted < 0 || p.Return != nil && (*p.Return < -1 || *p.Return > 10) {
			return errors.New("备份含无效行情")
		}
		last = p.Date
	}
	lock := c.lock(s.Key)
	lock.Lock()
	defer lock.Unlock()
	current := c.Cached(s.Key)
	if len(current.Points) > 0 {
		if current.Kind != s.Kind {
			return errors.New("备份中的行情类型与缓存冲突")
		}
		current.Points = merge(s.Points, current.Points)
		s = current
	} else {
		s.At = ""
	}
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	return disk.Replace(c.path(s.Key), b)
}
