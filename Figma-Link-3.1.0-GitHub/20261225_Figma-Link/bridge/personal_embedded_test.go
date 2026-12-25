package main

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"testing"
	"time"
)

// Run with FL_EMBEDDED=1 and playwright-core on NODE_PATH. The browser and
// bridge exchange the actual window messages over pipes, without a listener.
func TestEmbeddedWindow(t *testing.T) {
	if os.Getenv("FL_EMBEDDED") != "1" {
		t.Skip("set FL_EMBEDDED=1 for the embedded window smoke test")
	}
	p := sample(t)
	ticket := random(24)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "../tests/embedded.cjs")
	cmd.Stderr = os.Stderr
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cmd.ProcessState == nil {
			cancel()
			cmd.Wait()
		}
	}()
	enc := json.NewEncoder(input)
	if err := enc.Encode(M{"html": windowHTML(ticket)}); err != nil {
		t.Fatal(err)
	}
	lines := bufio.NewScanner(output)
	for lines.Scan() {
		req, err := decodeWindowRequest(lines.Bytes(), ticket)
		if err != nil {
			t.Fatal(err)
		}
		switch req.Route {
		case "state", "ready", "add", "quit":
		default:
			t.Fatalf("unexpected action %q in offline test", req.Route)
		}
		reply := p.handleWindowRequest(req)
		if reply.ticket != ticket {
			t.Fatal("reply belongs to a different window")
		}
		if err := enc.Encode(reply.script); err != nil {
			t.Fatal(err)
		}
	}
	if err := lines.Err(); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-p.a.exit:
	case <-time.After(2 * time.Second):
		t.Fatal("quit did not reach the test console")
	}
	saved, err := readBook(p.a)
	if err != nil {
		t.Fatal(err)
	}
	if f := saved.Files["EmbeddedTest"]; !saved.Ready || len(saved.Files) != 1 || f == nil || f.Name != "本地窗口测试" {
		t.Fatal("onboarding or file was not saved")
	}
}
