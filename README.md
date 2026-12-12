<div align="center">

<img src="icons/icon128.png" width="96" alt="DecodedLinks icon">

# DecodedLinks

**Copy URLs the way humans read them.**

![Chrome](https://img.shields.io/badge/Chrome-121%2B-1a73e8)
![Firefox](https://img.shields.io/badge/Firefox-140%2B-ff7139)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-555)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-188038)
![No tracking](https://img.shields.io/badge/tracking-none-188038)
[![MIT License](https://img.shields.io/badge/license-MIT-555)](LICENSE)

</div>

```diff
- https://example.com/%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9
+ https://example.com/العربية
```

Click the toolbar icon and pick one:

- **Copy decoded URL** copies the current tab's URL in readable form.
- **Copy hyperlink** copies the page title as a clickable link, so pasting into Word, Google Docs, Outlook, Notion, Slack or Teams gives you <ins>Example Site</ins> instead of a raw URL. You can edit the link text in the popup first; <kbd>Enter</kbd> copies it. Apps that only take plain text get the decoded URL.

<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>U</kbd> skips the popup and copies the decoded URL straight away, with a ✓ badge. To pick different keys, click **Change** at the bottom of the popup. To copy a link on the page instead, right-click it and choose **Copy decoded link**. It works with Arabic, Persian, Hebrew, Chinese, Japanese, Korean, emoji and other non-Latin text. No settings.

## Install

Download the zip for your browser from **[Releases](../../releases)**.

**Chrome:** unzip it, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder. You can change the shortcut at `chrome://extensions/shortcuts`.

**Firefox:** go to `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick the zip. Temporary add-ons are removed when Firefox restarts; a permanent install has to be signed by Mozilla through [AMO](https://addons.mozilla.org/developers/). Firefox keeps new toolbar buttons in the 🧩 menu, so pin it to see the ✓ badge. You can change the shortcut at `about:addons` → ⚙ → **Manage Extension Shortcuts**.

You can also load this repo folder directly in either browser. Firefox will warn about the Chrome-only `offscreen` permission, which the Firefox zip leaves out.

## Decodes the text, keeps the structure

| Kind of character | What happens |
| --- | --- |
| Non-ASCII letters: `%D8%B3`, `%E4%B8%AD`… | Decoded: `س`, `中` |
| Reserved ASCII: `%2F %3F %23 %26 %3D %25 %20` | Left as-is, so the URL means the same thing |
| Broken or partial UTF-8 | Left as-is |
| Invisible characters: bidi overrides, zero-width space, BOM, NBSP | Left as-is, so they can't spoof the URL |
| Punycode domains: `xn--mgbh0fb.xn--kgbechtv` | Decoded: `مثال.إختبار`, unless the label could pass for a Latin domain |

Paste the copied URL into the address bar and it opens the exact same page.

## Privacy

It only uses the `activeTab`, `clipboardWrite` and `contextMenus` permissions, plus `offscreen` as a clipboard fallback on Chrome before version 157. It reads the current tab's URL and title only when you click the icon or press the shortcut, never page content, and it makes no network requests, collects no analytics and stores nothing. Chrome's permission list shows no install warning for any of them.

## Dev

```
node --test test/decode.test.mjs   # decoder tests
node scripts/build.mjs             # writes dist/*-chrome.zip and dist/*-firefox.zip
```

The extension itself is plain JavaScript with no build step; the build script only packages it. The decoding logic is in [`src/decode.js`](src/decode.js). Both scripts need Node 22.12 or newer and have no dependencies.

**Releasing:** publish a GitHub release with a tag like `v1.2.0`. The [workflow](.github/workflows/release.yml) runs the tests, builds both zips with that version and attaches them to the release.

## License

[MIT](LICENSE) © drek124
