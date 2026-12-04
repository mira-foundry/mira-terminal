## Download

| System | File |
| --- | --- |
| macOS, Apple silicon | `Mira-Terminal-macos-arm64.dmg` |
| macOS, Intel | `Mira-Terminal-macos-x64.dmg` |
| Windows 10/11, x64 | `Mira-Terminal-windows-x64.exe` |
| Linux, x64 | `Mira-Terminal-linux-x64.AppImage` |

Homebrew: `brew tap mira-foundry/tap && brew trust --tap mira-foundry/tap && brew install --cask mira-terminal`

## First launch

**macOS, coming from 0.1.8 or earlier:** download this version once. From now on Mira finds new versions itself and offers to install them.

This preview is not notarized by Apple yet.

- **macOS:** if macOS says it cannot verify the app, open **System Settings › Privacy & Security** and choose **Open Anyway**. Or run `xattr -dr com.apple.quarantine "/Applications/Mira Terminal.app"` once.
- **Windows:** SmartScreen shows a warning. Choose **More info**, then **Run anyway**. Agents need [Git for Windows](https://git-scm.com/download/win).
- **Linux:** `chmod +x Mira-Terminal-linux-x64.AppImage`, then run it.

## Learn more

Documentation, guides and every release: [mira-terminal.com](https://www.mira-terminal.com) (see the [changelog](https://www.mira-terminal.com/changelog)).
