# Cape of Care Design System

Built following Anthropic's frontend-design skill: ground the design in the subject, plan tokens, review the plan
against generic defaults, then build and critique from screenshots.

## Brief

- **Subject:** a neighbourhood giving register for Hyderabad. Households pass on clothes, books, toys, stationery,
  blankets and utensils to verified children's homes. *Seva* is service; *setu* is a bridge.
- **Audience:** Hyderabad families on phones, college and working volunteers, staff at small children's homes
  (often on a shared phone or an old laptop), and one or two admins.
- **Primary job:** post an item or a need in under a minute, then see that it is going somewhere.

## Where the look comes from

Pochampally ikat, the resist-dyed cotton from Bhoodan Pochampally, about 40 km from Hyderabad. Its vocabulary is
indigo grounds, madder red and turmeric, with stepped diamond motifs whose edges blur where the dye bleeds. It is
specific to Telangana, made by hand, and about threads crossing: a fitting picture of a bridge between homes.

## Tokens

### Colour
| Name | Hex | Role |
|---|---|---|
| Neel (indigo) | `#24337A` | Structure: masthead, primary buttons, headings |
| Neel deep | `#161F4D` | Body text |
| Manjistha (madder) | `#B23A2E` | Urgent needs, errors, the motif |
| Haldi (turmeric) | `#E3A92B` | Pledged, highlights, active nav (fill only, never text) |
| Neem | `#3C7A4C` | Received, approved, success |
| Wash | `#EEF0F7` | Page background: a blue-washed cotton, deliberately not cream |

Surfaces are plain white. Neutrals are indigo-tinted, never grey-black.

### Type
- **Anek Telugu Variable** (Ek Type) for everything. It is an Indian foundry's face with Telugu and Latin in one
  family, so the planned Telugu voice/UI support needs no second font.
- The width axis does the work a second family usually would:
  - Display headlines: `wdth 118`, weight 700–760, tight tracking. Wide letterforms read as banner cloth.
  - Body: `wdth 100`, weight 400, 16px, line-height 1.55.
  - Compact data (quantities, form labels): `wdth 88`, weight 600.
- Scale: 13 / 15 / 16 / 19 / 24 / 32 / 44 / 60.
- Sentence case everywhere. No all-caps labels, no eyebrow labels above every heading.

### Shape
- Radius by hierarchy: 6px on inputs and buttons, 14px on object tiles (a listing, a need), 0 on page structure.
- No drop shadows. Elevation comes from white on wash.
- Rules (1px `#D5DAEA`) separate sections. Boxes are only for real objects.

## Logo

A spoon wearing a cape, over a ribbon with the name.

- **Full logo** (`public/brand/cape-of-care-logo.svg`): the spoon is white, so use it only on neel, and large enough to
  read the ribbon (about 280px wide). Used on the desktop landing page.
- **Mark** (`BrandMark` in `src/components/Brand.tsx`): the spoon and cape without the ribbon. Used in the masthead and on
  the volunteer certificate, always on neel.
- **Tab icon** (`public/favicon.svg`): the mark on a neel tile.

## Layout

```
Desktop (≥1024px)
┌──────────────────────────────────────────────────────────────────────────┐
│ ◆ Cape of Care   Donate  Needs  Volunteer  Organisation        View as ▾  (A)│  neel masthead
├◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇┤  ikat band
│                                                                          │
│  Needed now in Madhapur                          │ Your listings         │
│  Sneha Balala Nilayam needs                      │ ─ row                 │
│  10 more ruled notebooks.          (wide, 60px)  │ ─ row                 │
│  [List an item]   See all 7 needs                │                       │
│  ───────────────────────────────────────────     │ How giving works      │
│  More needs              (rows, 2 columns)       │ 1 / 2 / 3             │
│  ───────────────────────────────────────────     │                       │
│  What neighbours are giving   (photo tiles x3)   │                       │
└──────────────────────────────────────────────────────────────────────────┘

Phone (<1024px)
┌───────────────────────┐
│ ◆ Cape of Care   Demo ▾   │  slim masthead
├◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆◇◆┤
│ Needed now in Madhapur│
│ Sneha Balala Nilayam  │
│ needs 10 more ruled   │
│ notebooks.            │
│ [   List an item    ] │
│ ───────────────────── │
│ More needs (stacked)  │
├───────────────────────┤
│ ⌂   ♡   ✋   ▣   ☺    │  bottom tabs (thumb reach)
└───────────────────────┘
```

- Everything is left-aligned. Content max width is 1200px, with a 12-column grid on desktop and one column on phones.
- Wide screens get a right-hand column for personal state ("your listings", "your needs").

## Principles

1. **The real need is the hero.** The Donate page opens with the most urgent unmet item, in words, not a slogan.
2. **Spend boldness once.** The ikat band under the masthead is the one decorative element. Everything else is quiet
   indigo on wash.
3. **Structure is information.** Cards only for objects you can act on; lists are rows; numbers only for real
   sequences (the 3 listing steps, the 3 giving steps).
4. **One orchestrated motion.** Progress bars draw in once on load. Nothing else animates by itself, and
   `prefers-reduced-motion` turns it off.
5. **Plain, active words.** Buttons say what happens ("Publish listing" → "Listing published"). Errors say what to do.

## Review against generic defaults

| Default I nearly reached for | Changed to | Why |
|---|---|---|
| Dark sidebar app shell | Neel masthead with ikat band | A sidebar is generic SaaS. A masthead plus a woven band reads as a place, and frees desktop width. |
| White rounded card around every section | Rules and rows; tiles only for listings and needs | Card soup flattens hierarchy. |
| Big number + small label hero | A sentence naming a real home and a real shortfall | More specific, and it changes with the data. |
| Pill badges for every status | Small coloured text with a ◆ diamond (borrowed from the motif) | Fewer shapes competing. |
| Two contrasting sans families | One Indian variable family, varied by width | Coherent, local, and ready for Telugu. |
| Fade-up on every section | Only the progress bars draw in | A single moment lands better. |
