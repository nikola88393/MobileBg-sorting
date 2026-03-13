# Mobile.bg Global Price Sort (Desktop)

Chrome Extension (Manifest V3) that reorders Mobile.bg desktop search results by price (ascending), ignoring VIP/promoted priority.

## What It Does

- Detects desktop search pages on Mobile.bg
- Fetches all result pages from the Mobile.bg API
- Deduplicates adverts and parses EUR price
- Sorts globally by price ascending
- Re-renders all listings in the current page container

## Load Locally in Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select this folder (`mobile-extension`)

## Notes

- Works on desktop layout (`.ads2023` / `.item`)
- If changes do not appear, reload the extension and refresh the page
