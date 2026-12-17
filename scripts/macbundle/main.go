// Command macbundle cross-compiles a Universal 2 executable and preserves its
// Unix mode inside the distribution zip, even when packaging on Windows.
package main

import (
	"archive/zip"
	"bytes"
	"debug/macho"
	_ "embed"
	"encoding/binary"
	"fmt"
	"image/png"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const alignment = 14

//go:embed Info.plist
var plist string

const bundle = "四时.app/Contents/"

func universal(dir string) ([]byte, error) {
	var out bytes.Buffer
	order := binary.BigEndian
	architectures := []string{"amd64", "arm64"}
	out.Write(make([]byte, 8+20*len(architectures)))
	order.PutUint32(out.Bytes(), macho.MagicFat)
	order.PutUint32(out.Bytes()[4:], uint32(len(architectures)))
	for i, arch := range architectures {
		env := append(os.Environ(), "GOOS=darwin", "GOARCH="+arch, "CGO_ENABLED=0")
		// The host's go vet skips the macOS window and file panels.
		vet := exec.Command("go", "vet", "./...")
		vet.Env, vet.Stderr = env, os.Stderr
		if err := vet.Run(); err != nil {
			return nil, fmt.Errorf("go vet darwin/%s: %w", arch, err)
		}
		dst := filepath.Join(dir, "sishi-"+arch)
		cmd := exec.Command("go", "build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w", "-o", dst, ".")
		cmd.Env = env
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			return nil, err
		}
		body, err := os.ReadFile(dst)
		if err != nil {
			return nil, err
		}
		f, err := macho.NewFile(bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		if f.Type != macho.TypeExec || f.Cpu != []macho.Cpu{macho.CpuAmd64, macho.CpuArm64}[i] {
			return nil, fmt.Errorf("unexpected Mach-O for %s", arch)
		}
		padding := (-out.Len()) & ((1 << alignment) - 1)
		out.Write(make([]byte, padding))
		offset := out.Len()
		entry := out.Bytes()[8+20*i:]
		for j, n := range []uint32{uint32(f.Cpu), f.SubCpu, uint32(offset), uint32(len(body)), alignment} {
			order.PutUint32(entry[j*4:], n)
		}
		out.Write(body)
	}
	return out.Bytes(), nil
}

// Inspect the final binary after the signer has rewritten the fat header.
func checkBinary(body []byte) error {
	check, err := macho.NewFatFile(bytes.NewReader(body))
	if err != nil {
		return err
	}
	if len(check.Arches) != 2 || check.Arches[0].Cpu != macho.CpuAmd64 || check.Arches[1].Cpu != macho.CpuArm64 {
		return fmt.Errorf("invalid universal binary")
	}
	for _, arch := range check.Arches {
		signed := false
		for _, load := range arch.Loads {
			if arch.ByteOrder.Uint32(load.Raw()) == 0x1d { // LC_CODE_SIGNATURE
				signed = true
			}
		}
		if !signed || arch.Type != macho.TypeExec || arch.Offset%(1<<alignment) != 0 {
			return fmt.Errorf("invalid signed slice for %s", arch.Cpu)
		}
	}
	return nil
}

func checkIcon(data []byte) error {
	size := func(b []byte) int { return int(binary.BigEndian.Uint32(b[4:])) }
	if len(data) < 8 || string(data[:4]) != "icns" || size(data) != len(data) {
		return fmt.Errorf("invalid ICNS header")
	}
	want := map[string]int{"icp4": 16, "icp5": 32, "icp6": 64, "ic07": 128, "ic08": 256, "ic09": 512, "ic10": 1024,
		"ic11": 32, "ic12": 64, "ic13": 256, "ic14": 512}
	for b := data[8:]; len(b) > 0; {
		if len(b) < 8 || size(b) <= 8 || size(b) > len(b) {
			return fmt.Errorf("invalid ICNS chunk")
		}
		key := string(b[:4])
		img, err := png.DecodeConfig(bytes.NewReader(b[8:size(b)]))
		if err != nil || img.Width != want[key] || img.Height != want[key] {
			return fmt.Errorf("bad icon %s", key)
		}
		delete(want, key)
		b = b[size(b):]
	}
	if len(want) > 0 {
		return fmt.Errorf("missing ICNS images: %v", want)
	}
	return nil
}

func packageMac(dest, version, signer string) error {
	if !regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`).MatchString(version) {
		return fmt.Errorf("invalid app version %q", version)
	}
	dir, err := os.MkdirTemp("", "sishi-build-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	exe, err := universal(dir)
	if err != nil {
		return err
	}
	icon, err := os.ReadFile("dist/Sishi.icns")
	if err != nil {
		return err
	}
	if err := checkIcon(icon); err != nil {
		return err
	}
	app := filepath.Join(dir, "四时.app")
	contents := filepath.Join(app, "Contents")
	for name, body := range map[string][]byte{
		"Info.plist":           []byte(strings.ReplaceAll(plist, "@VERSION@", version)),
		"Resources/Sishi.icns": icon,
		"MacOS/Sishi":          exe,
	} {
		path := filepath.Join(contents, name)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			return err
		}
		if err := os.WriteFile(path, body, 0644); err != nil {
			return err
		}
	}
	binary := filepath.Join(contents, "MacOS", "Sishi")
	cmd := exec.Command(signer, "--config-file", "/dev/null", "sign", app)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return err
	}
	var data bytes.Buffer
	w := zip.NewWriter(&data)
	items := []struct {
		name, path string
		mode       fs.FileMode
	}{
		{bundle + "Info.plist", filepath.Join(contents, "Info.plist"), 0644},
		{bundle + "MacOS/Sishi", binary, 0755},
		{bundle + "Resources/Sishi.icns", filepath.Join(contents, "Resources/Sishi.icns"), 0644},
		{bundle + "_CodeSignature/CodeResources", filepath.Join(contents, "_CodeSignature/CodeResources"), 0644},
		{"四时随身版.html", "dist/四时随身版.html", 0644},
		{"macOS快速上手.txt", "docs/快速上手.txt", 0644},
		{"THIRD_PARTY_NOTICES.txt", "THIRD_PARTY_NOTICES.txt", 0644},
	}
	for _, item := range items {
		content, err := os.ReadFile(item.path)
		if err != nil {
			return err
		}
		if item.path == binary {
			if err := checkBinary(content); err != nil {
				return err
			}
		}
		h := &zip.FileHeader{Name: "四时-macOS/" + item.name, Method: zip.Deflate, Modified: time.Now()}
		h.SetMode(item.mode)
		entry, err := w.CreateHeader(h)
		if err != nil {
			return err
		}
		if _, err = entry.Write(content); err != nil {
			return err
		}
	}
	if err = w.Close(); err != nil {
		return err
	}
	z, err := zip.NewReader(bytes.NewReader(data.Bytes()), int64(data.Len()))
	if err != nil {
		return err
	}
	if len(z.File) != len(items) {
		return fmt.Errorf("unexpected macOS package contents")
	}
	for i, f := range z.File {
		if f.Name != "四时-macOS/"+items[i].name || f.Mode() != items[i].mode || f.UncompressedSize64 == 0 {
			return fmt.Errorf("invalid zip entry %s", f.Name)
		}
	}
	return os.WriteFile(dest, data.Bytes(), 0644)
}

func main() {
	if len(os.Args) != 4 {
		log.Fatal("Usage: go run ./scripts/macbundle <output.zip> <version> <rcodesign>")
	}
	if err := packageMac(os.Args[1], os.Args[2], os.Args[3]); err != nil {
		log.Fatal(err)
	}
	fmt.Println("Verified macOS Universal 2:", os.Args[1])
}
