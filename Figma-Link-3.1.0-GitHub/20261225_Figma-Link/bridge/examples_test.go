package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestPublicExamples(t *testing.T) {
	examples, err := filepath.Glob("../examples/*.json")
	if err != nil || len(examples) < 2 {
		t.Fatal("missing example design packages", err)
	}
	for _, path := range examples {
		t.Run(filepath.Base(path), func(t *testing.T) {
			payload, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var data M
			if err := json.Unmarshal(payload, &data); err != nil {
				t.Fatal(err)
			}
			d, file, err := parseDesign(data)
			if err != nil || file != nil || d.Target != "" || d.State != "pending" || data["mode"] != "pending" {
				t.Fatal("public examples must be valid, unassigned pending tasks", err)
			}
		})
	}
}
