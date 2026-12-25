package main

import (
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The original local job relay limits labels to 500 bytes. Preserve full
// Unicode titles for matching and display in the Mac and plugin interfaces.
func hubLabel(s string) string {
	if len(s) <= 500 {
		return s
	}
	end := 497
	for !utf8.RuneStart(s[end]) {
		end--
	}
	return s[:end] + "…"
}
func validTitle(n string) bool {
	return utf8.ValidString(n) && strings.TrimSpace(n) != "" && len(n) <= 1200 && strings.IndexFunc(n, unicode.IsControl) < 0
}
func (f *linked) originalName() string {
	if f.BranchName != "" {
		return f.BranchName
	}
	return f.Name
}
func (f *linked) displayName() string {
	if f.Alias != "" {
		return f.Alias
	}
	return f.originalName()
}
func (f *linked) linkURL(node string) string {
	if f == nil {
		return ""
	}
	u := designURL(f.Key, node)
	if f.Parent == "" || u == "" {
		return u
	}
	if !validKey.MatchString(f.Parent) {
		return ""
	}
	return strings.Replace(u, "/design/", "/design/"+f.Parent+"/branch/", 1)
}
func (p *personal) fileRow(f *linked) M {
	parent, name := "", f.displayName()
	if owner := p.Files[f.Parent]; owner != nil {
		parent = owner.displayName()
		if f.BranchName == "" && f.Alias == "" && f.Name == owner.Name {
			name = "待核对分支名"
		}
	}
	if strings.HasPrefix(name, "Figma · ") && f.Alias == "" {
		if f.Parent == "" {
			name = "待核对文件名"
		} else {
			name = "待核对分支名"
		}
	}
	return M{"key": f.Key, "name": name, "parent": f.Parent, "parentName": parent, "alias": f.Alias, "originalName": f.originalName(), "managed": !f.Discovered, "star": f.Star, "group": f.Group, "access": f.access(), "page": f.page, "updated": f.Updated, "off": f.Off}
}
func pageNames(raw any) []M {
	items, _ := raw.([]any)
	out := []M{}
	for _, it := range items {
		row, _ := it.(M)
		id, name := str(row, "id"), str(row, "name")
		if validNode.MatchString(id) && validTitle(name) {
			out = append(out, M{"id": id, "name": name})
		}
		if len(out) >= 300 {
			break
		}
	}
	return out
}
func (p *personal) checkParent(f *linked) error {
	if f.Parent == "" {
		return nil
	}
	bad := errors.New("该链接的主文件与现有分支记录不符，请重新核对")
	if old := p.Files[f.Key]; old != nil && old.Parent != "" && old.Parent != f.Parent {
		return bad
	}
	if parent := p.Files[f.Parent]; parent != nil && parent.Parent != "" {
		return bad
	}
	for _, child := range p.Files {
		if child.Parent == f.Key {
			return bad
		}
	}
	return nil
}
func (p *personal) ambiguous(current, key string) bool {
	chosen := p.Files[key]
	count := 0
	for _, f := range p.Files {
		if f.Off {
			continue
		}
		if f.originalName() == current {
			count++
		}
		if f != chosen && f.originalName() == chosen.originalName() {
			return true
		}
	}
	return count > 1
}

// Accept a pasted branch URL as evidence for a legacy standalone entry. Never
// replace an established name, alias, explicit disconnect or live session.
func (p *personal) addLinks(lines []string, group string) error {
	incoming := map[string]*linked{}
	for _, line := range lines {
		f, _, err := parseLink(line)
		if err != nil || f.Name == "" {
			return errors.New("请核对 Figma 文件或分支链接")
		}
		if err = p.checkParent(f); err != nil {
			return err
		}
		if prior := incoming[f.Key]; prior != nil {
			if f.Parent == "" {
				continue
			}
			if prior.Parent != "" && prior.Parent != f.Parent {
				return errors.New("同一分支对应了两个主文件，请核对链接")
			}
		}
		f.Group = group
		incoming[f.Key] = f
	}
	n := 0
	for k, f := range incoming {
		if owner := incoming[f.Parent]; owner != nil && owner.Parent != "" {
			return errors.New("分支不能作为其他分支的主文件")
		}
		if p.Files[k] == nil {
			n++
		}
	}
	if n+len(p.Files) > 500 {
		return errors.New("关联文件超过 500 个")
	}
	changed := false
	for k, f := range incoming {
		if old := p.Files[k]; old != nil {
			if f.Parent != "" && old.Parent == "" {
				old.Parent = f.Parent
				changed = true
			}
			if old.Discovered {
				old.Discovered = false
				old.Group = group
				changed = true
			}
			continue
		}
		p.Files[k] = f
		delete(p.Ignored, k)
		changed = true
	}
	if !changed {
		return errors.New("这些文件已在列表中，已断开的文件请手动重连")
	}
	return nil
}

// The REST file response advertises branch names and keys, never writable sessions.
// Preserve user-managed entries if a later response is incomplete.
func (p *personal) discoverLocked(f *linked, data M) error {
	changed := false
	if parent := str(data, "mainFileKey"); validKey.MatchString(parent) && parent != f.Key && f.Parent == "" {
		candidate := linked{Key: f.Key, Parent: parent}
		if p.checkParent(&candidate) == nil {
			f.Parent = parent
			changed = true
		}
	}
	if name := str(data, "name"); validTitle(name) && f.Name != name && !f.live() && f.BranchName == "" {
		f.Name = name
		changed = true
	}
	f.nextDiscovery = time.Now().Add(6 * time.Hour)
	list, _ := data["branches"].([]any)
	if f.Parent == "" {
		for _, raw := range list {
			row, _ := raw.(M)
			k, n := str(row, "key"), str(row, "name")
			if !validKey.MatchString(k) || k == f.Key || p.Ignored[k] || !validTitle(n) {
				continue
			}
			if p.checkParent(&linked{Key: k, Parent: f.Key}) != nil {
				continue
			}
			child := p.Files[k]
			if child == nil {
				if len(p.Files) >= 500 {
					continue
				}
				child = &linked{Key: k, Name: n, Parent: f.Key, Discovered: true, Group: f.Group, Updated: time.Now().Unix()}
				p.Files[k] = child
				changed = true
			}
			if child.Off {
				continue
			}
			if child.Parent == "" {
				child.Parent = f.Key
				changed = true
			}
			if !child.live() && child.BranchName != n {
				child.BranchName = n
				changed = true
			}
		}
	}
	if changed {
		return p.save()
	}
	return nil
}

// Serialize background discovery and let explicit commands run independently.
// Never attempt a refresh for unconfigured or logged-out accounts.
func (p *personal) branchLoop() {
	timer := time.NewTimer(time.Second)
	defer timer.Stop()
	for {
		select {
		case <-p.a.exit:
			return
		case <-timer.C:
		}
		p.account.Lock()
		enabled := p.account.Access != "" && p.account.errorText == ""
		p.account.Unlock()
		key := ""
		if enabled {
			p.mu.Lock()
			if time.Now().After(p.discoveryAfter) {
				for _, f := range p.Files {
					if f.Parent != "" || f.Off || f.Discovered || time.Now().Before(f.nextDiscovery) {
						continue
					}
					key = f.Key
					f.nextDiscovery = time.Now().Add(30 * time.Minute)
					break
				}
			}
			p.mu.Unlock()
		}
		if key != "" {
			_, _ = p.cloud(key, "", "branches", M{})
		}
		timer.Reset(5 * time.Second)
	}
}
