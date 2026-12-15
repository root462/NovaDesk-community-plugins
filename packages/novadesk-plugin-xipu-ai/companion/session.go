package main

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

var errLoginBusy = errors.New("Another XIPU sign-in is in progress.")

func holdSessionLock() error {
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return errors.New("Could not locate the XIPU user's home directory.")
	}
	dir := filepath.Join(home, ".novadesk-xipu")
	if err := privateSessionDir(dir); err != nil {
		return errors.New("Could not open a private XIPU session directory in the user profile.")
	}
	// Keep the inode stable across logins. The OS releases the lock when this handle closes.
	file, err := os.OpenFile(filepath.Join(dir, "login.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return errors.New("Could not open the XIPU sign-in lock.")
	}
	defer file.Close()
	if err := lockSessionFile(file); err != nil {
		if errors.Is(err, errLoginBusy) {
			return errLoginBusy
		}
		return errors.New("Could not acquire the XIPU sign-in lock.")
	}
	if err := json.NewEncoder(os.Stdout).Encode(map[string]string{"dir": dir}); err != nil {
		return err
	}
	if err := os.Stdout.Close(); err != nil {
		return err
	}
	_, err = io.Copy(io.Discard, os.Stdin)
	return err
}
