// Command macbundle cross-compiles a Universal 2 executable and preserves its
// Unix mode inside the distribution zip, even when packaging on Windows.
package main

import (
	"archive/zip"
	"bytes"
	"debug/macho"
	"encoding/binary"
	"fmt"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

const alignment = 14

func universal(dir string) ([]byte, error) {
	var out bytes.Buffer
	order := binary.BigEndian
	architectures := []string{"amd64", "arm64"}
	out.Write(make([]byte, 8+20*len(architectures)))
	order.PutUint32(out.Bytes(), macho.MagicFat)
	order.PutUint32(out.Bytes()[4:], uint32(len(architectures)))
	for i, arch := range architectures {
		dst := filepath.Join(dir, "sishi-"+arch)
		cmd := exec.Command("go", "build", "-trimpath", "-buildvcs=false", "-ldflags", "-s -w", "-o", dst, ".")
		cmd.Env = append(os.Environ(), "GOOS=darwin", "GOARCH="+arch, "CGO_ENABLED=0")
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
	check, err := macho.NewFatFile(bytes.NewReader(out.Bytes()))
	if err != nil {
		return nil, err
	}
	if len(check.Arches) != 2 || check.Arches[0].Cpu != macho.CpuAmd64 || check.Arches[1].Cpu != macho.CpuArm64 {
		return nil, fmt.Errorf("invalid universal binary")
	}
	return out.Bytes(), nil
}

func packageMac(dest string) error {
	dir, err := os.MkdirTemp("", "sishi-build-*")
	if err != nil {
		return err
	}
	defer os.Remove(dir)
	defer os.Remove(filepath.Join(dir, "sishi-amd64"))
	defer os.Remove(filepath.Join(dir, "sishi-arm64"))
	exe, err := universal(dir)
	if err != nil {
		return err
	}
	var data bytes.Buffer
	w := zip.NewWriter(&data)
	for _, item := range []struct {
		name, path string
		mode       fs.FileMode
	}{
		{"四时", "", 0755},
		{"四时随身版.html", "dist/四时随身版.html", 0644},
		{"macOS快速上手.txt", "docs/快速上手.txt", 0644},
		{"THIRD_PARTY_NOTICES.txt", "THIRD_PARTY_NOTICES.txt", 0644},
	} {
		content := exe
		if item.path != "" {
			content, err = os.ReadFile(item.path)
			if err != nil {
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
	return os.WriteFile(dest, data.Bytes(), 0644)
}

func main() {
	if len(os.Args) != 2 {
		log.Fatal("Usage: go run ./scripts/macbundle <output.zip>")
	}
	if err := packageMac(os.Args[1]); err != nil {
		log.Fatal(err)
	}
	fmt.Println("Verified macOS Universal 2:", os.Args[1])
}
