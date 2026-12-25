package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"
)

func recordSize(t *record) int64 { b, _ := json.Marshal(t); return int64(len(b)) }
func (p *personal) storageLocked() M {
	var pending, source, preview, logs int64
	var available [3]int64
	for _, d := range p.Designs {
		pictures := d.PreviewBytes + d.ShotBytes
		if d.State != "done" {
			pending += d.SourceBytes + pictures
			continue
		}
		source += d.SourceBytes
		preview += pictures
		if !d.Star {
			available[0] += d.SourceBytes
			available[1] += pictures
		}
	}
	for _, r := range p.Tasks {
		size := recordSize(r)
		logs += size
		if r.Done || r.Failed {
			available[2] += size
		}
	}
	return M{"pending": pending, "source": source, "preview": preview, "logs": logs, "removable": available, "days": append([]int{}, p.Retain...)}
}
func (p *personal) storageActionLocked(m M) error {
	switch str(m, "action") {
	case "policy":
		raw, _ := m["days"].([]any)
		if len(raw) != 3 {
			return errors.New("请选择三个保留周期")
		}
		var days []int
		for _, v := range raw {
			n, ok := v.(float64)
			if !ok || n != float64(int(n)) || n < 0 || n > 3650 {
				return errors.New("保留天数需在 0 至 3650 之间")
			}
			days = append(days, int(n))
		}
		old := p.Retain
		p.Retain = days
		if e := p.save(); e != nil {
			p.Retain = old
			return e
		}
		p.nextClean = time.Now()
		return nil
	case "clean":
		if m["confirmed"] != true {
			return errors.New("请先确认清理范围")
		}
		e := p.cleanupLocked(m)
		if err := p.save(); err != nil {
			return err
		}
		return e
	}
	return errors.New("未知存储操作")
}
func (p *personal) cleanupLocked(manual M) error {
	now := time.Now()
	if manual == nil {
		p.nextClean = now.Add(12 * time.Hour)
	}
	due := func(i int, at int64) bool {
		if manual != nil {
			return manual[[]string{"source", "preview", "logs"}[i]] == true
		}
		return len(p.Retain) == 3 && p.Retain[i] > 0 && at > 0 && now.Unix()-at >= int64(p.Retain[i])*86400
	}
	remove := func(file string) error {
		e := os.Remove(path(file))
		if os.IsNotExist(e) {
			return nil
		}
		return e
	}
	for _, d := range p.Designs {
		if d.Star || d.State != "done" {
			continue
		}
		if !d.SourceGone && due(0, d.Finished) {
			if e := remove(d.file("source")); e != nil {
				return e
			}
			d.SourceGone = true
			d.SourceBytes = 0
		}
		if !d.PreviewGone && due(1, d.Finished) {
			for i := 0; i < d.Previews; i++ {
				if e := remove(d.file(fmt.Sprint("preview", i))); e != nil {
					return e
				}
			}
			for i := 0; i < d.Shots; i++ {
				if e := remove(d.file(fmt.Sprint("shot", i))); e != nil {
					return e
				}
			}
			d.ShotBytes = 0
			d.PreviewBytes = 0
			d.Previews = 0
			d.Shots = 0
			d.Interactive = false
			d.PreviewGone = true
		}
	}
	keep := []*record{}
	for _, r := range p.Tasks {
		if r.At == 0 {
			if t, e := time.ParseInLocation("2006-01-02 15:04", fmt.Sprint(now.Year(), "-", r.Time), time.Local); e == nil {
				if t.After(now) {
					t = t.AddDate(-1, 0, 0)
				}
				r.At = t.Unix()
			}
		}
		if !(r.Done || r.Failed) || !due(2, r.At) {
			keep = append(keep, r)
		}
	}
	p.Tasks = keep
	return nil
}
