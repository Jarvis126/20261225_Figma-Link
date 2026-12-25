package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
)

// A 2.0 user who already migrated to 3.0 may still have Figma pointing at
// Plugin, not Plugin3. Only refresh known, unmodified 3.0.x builds.
var originalPersonal = map[string]string{
	"manifest.json": "dba4d1795a4c544e8c572f2bf73b3bf84262ec2bf116ce82ec7e2f03cfe9f51a",
	"code.js":       "27ea64c8e9ec793cd57ccceab54ffb62a894d567ce23f97de2209e5af52f3853",
	"ui.html":       "0a8f3c46ca8e7dd27985184cad7c7624d8e4c25259ef4ea5efc89f2e5baed46a",
}

var patchPersonal = map[string]string{
	"code.js": "913222584e13ac592d6018153605015c5b0cc6588ae3cf3661145f6bd375ff8d",
	"ui.html": "f07f70eed5e1f12c96cdd4197501ffc87462fbe8e9136e644d1553b2c71a7065",
}

func (p *personal) refreshMigrated() error {
	from := p.a.folder
	old := filepath.Join(filepath.Dir(from), "Plugin")
	if info, e := os.Lstat(old); e != nil || !info.IsDir() {
		return nil
	}
	current := map[string][]byte{}
	update := map[string][]byte{}
	for _, name := range []string{"manifest.json", "code.js", "ui.html"} {
		file := filepath.Join(old, name)
		info, e := os.Lstat(file)
		if e != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
			return nil
		}
		b, e := os.ReadFile(file)
		if e != nil {
			return e
		}
		next, e := os.ReadFile(filepath.Join(from, name))
		if e != nil {
			return e
		}
		if bytes.Equal(b, next) {
			continue
		}
		raw := b
		if name == "ui.html" {
			if len(p.a.g.token) != 24 {
				return nil
			}
			raw = bytes.Replace(b, []byte(p.a.g.token), []byte("__LOCAL_LINK_SECRET__"), 1)
		}
		sum := sha256.Sum256(raw)
		if hex.EncodeToString(sum[:]) != originalPersonal[name] && hex.EncodeToString(sum[:]) != patchPersonal[name] {
			return nil
		}
		current[name] = b
		update[name] = next
	}
	if len(update) == 0 {
		return nil
	}
	backup := old + "-before-3.1.0"
	if e := os.Mkdir(backup, 0700); e != nil && !os.IsExist(e) {
		return e
	}
	info, e := os.Lstat(backup)
	if e != nil || !info.IsDir() {
		return errors.New("插件备份目录不可用")
	}
	for name := range originalPersonal {
		path := filepath.Join(backup, name)
		raw, err := os.ReadFile(filepath.Join(old, name))
		if err != nil {
			return err
		}
		if info, err := os.Lstat(path); err == nil {
			prev, err := os.ReadFile(path)
			if !info.Mode().IsRegular() || err != nil || !bytes.Equal(raw, prev) {
				return errors.New("保留原插件备份，未覆盖")
			}
		} else if os.IsNotExist(err) {
			if err = putFile(path, raw, 0600); err != nil {
				return err
			}
		} else {
			return err
		}
	}
	for name, b := range update {
		if e := putFile(filepath.Join(old, name), b, 0600); e != nil {
			for n, original := range current {
				putFile(filepath.Join(old, n), original, 0600)
			}
			return e
		}
	}
	return nil
}

// Plugin3 is managed by the desktop app. Back up any differing installation
// privately before updating in place so Figma can retain its existing path.
func (a *console) backupPlugin3(resource string) error {
	info, err := os.Lstat(a.folder)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil || !info.IsDir() {
		return errors.New("插件目录不可用，原内容未修改")
	}
	files := map[string][]byte{}
	different := false
	var token string
	_ = load("plugin.json", &token)
	for name := range originalPersonal {
		file := filepath.Join(a.folder, name)
		st, e := os.Lstat(file)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil || !st.Mode().IsRegular() || st.Size() > 2<<20 {
			return errors.New("插件文件异常，原内容未修改")
		}
		old, e := os.ReadFile(file)
		if e != nil {
			return e
		}
		next, e := os.ReadFile(filepath.Join(resource, "Plugin", name))
		if e != nil {
			return e
		}
		if name == "ui.html" {
			next = bytes.Replace(next, []byte("__LOCAL_LINK_SECRET__"), []byte(token), 1)
		}
		files[name] = old
		if !bytes.Equal(old, next) {
			different = true
		}
	}
	if !different {
		return nil
	}
	folder, e := os.MkdirTemp(filepath.Dir(a.folder), "Plugin3-before-3.1.0-")
	if e != nil {
		return e
	}
	for name, b := range files {
		if e = putFile(filepath.Join(folder, name), b, 0600); e != nil {
			return e
		}
	}
	return nil
}
