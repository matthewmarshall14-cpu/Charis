# Charis

A Bible app that reads like a printed book. It's built for the Galaxy Z Fold:

- **Folded (cover screen):** one page at a time.
- **Unfolded:** a two-page spread with a spine down the middle.
- **Page turns:** drag a page with your finger, or tap the outer edge. It animates as a 3D turning page. You can switch to a slide or an instant turn in Settings.
- **Navigation like Literal Word:** tap the reference (e.g. "John 3") for a colour-coded grid of books, then chapters, then verses. Your recent places show as chips at the top.
- **Highlights, notes and bookmarks:** tap any verse (or several) to pick one of 5 highlight colours, write a note, add a bookmark or copy the text. Everything you save is listed in the Library (the ribbon icon).
- **Search** the whole Bible, one testament or the current book. You can also type a reference such as `rom 8 28`.
- **Settings:** theme (light / paper / dark / match phone), text size, line spacing, typeface, one verse per line or flowing paragraphs, and the page layout.

## Translations

| Translation | How it works |
|---|---|
| BSB (Berean Standard Bible) | Built in and works offline. Public domain, modern English. |
| KJV | Built in and works offline. Public domain. |
| ASV | Built in and works offline. Public domain. |
| ESV | Loaded online with a free personal key from https://api.esv.org |
| NLT | Loaded online with a free personal key from https://api.nlt.to |
| NIV and others | Loaded through https://scripture.api.bible with your key, if your key has access to that translation. After adding the key, tap "Find translations for my API.Bible key". |

ESV, NLT and NIV are copyrighted. No app can legally ship their text without a licence, so this one gets the text from each publisher's own service using your key. Keys are saved only on your phone.

## Putting it on your Fold

The app is a Progressive Web App (PWA). It's a website that installs like a normal app, with its own icon, full screen and offline reading.

1. Host this folder on any HTTPS static host. GitHub Pages is free:
   push the folder to a repository, then go to Settings → Pages → Deploy from branch.
2. On the Fold, open the site in Chrome or Samsung Internet.
3. Open the menu and choose **Add to Home screen**, then **Install**.

To run it on a computer for testing: `python3 -m http.server` in this folder, then open http://localhost:8000.

## Files

- `index.html`: the page structure
- `styles.css`: the look, themes and page-turn styling
- `app.js`: pagination, page turning, navigation, annotations, search, settings and online translations
- `books.js`: the 66 books, with abbreviations, chapter counts and colour categories
- `data/*.json`: the built-in translations (book → chapter → verse text)
- `sw.js` and `manifest.webmanifest`: offline support and installation
