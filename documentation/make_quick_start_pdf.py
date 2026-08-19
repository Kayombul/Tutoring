"""One-page PeerTute quick-start, A4, vector text.

Colours are the app's own palette so the handout, the store listing and the app read as one
product. Layout is a 2x2 grid of numbered cards under a brand band, with a safety strip at the
foot — the four things a new user has to do, and the one thing they must know.
"""
from reportlab.lib.colors import HexColor, Color
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from PIL import Image
import pathlib

W, H = A4  # 595 x 842 pt

TEAL      = HexColor("#0E8074")
TEAL_DARK = HexColor("#0B615A")
HONEY     = HexColor("#E0A02E")
INK       = HexColor("#1B2422")
INK_SOFT  = HexColor("#5A6866")
SURFACE   = HexColor("#FBF9F5")
WHITE     = HexColor("#FFFFFF")
OK        = HexColor("#157F5B")
OK_BG     = HexColor("#E4F3EC")
WARN_BG   = HexColor("#FBF0DA")
WARN      = HexColor("#9A6412")

# Segoe UI if present (this is a Windows machine); Helvetica otherwise. Never fail over a font.
def _font(name, filename, fallback):
    try:
        pdfmetrics.registerFont(TTFont(name, f"C:/Windows/Fonts/{filename}"))
        return name
    except Exception:
        return fallback

BOLD  = _font("SegoeUIBold", "segoeuib.ttf", "Helvetica-Bold")
REG   = _font("SegoeUI", "segoeui.ttf", "Helvetica")
SEMI  = _font("SegoeUISemi", "segoeuisl.ttf", BOLD)

c = canvas.Canvas("PeerTute-Quick-Start.pdf", pagesize=A4)
c.setTitle("PeerTute — Quick Start")
c.setAuthor("Funtiva Tech")

# ---------------------------------------------------------------- background
c.setFillColor(SURFACE)
c.rect(0, 0, W, H, stroke=0, fill=1)

# ---------------------------------------------------------------- brand band
BAND_H = 108
# Faked gradient: vertical strips from teal to tealDark. Cheap, and prints predictably.
steps = 120
for i in range(steps):
    t = i / (steps - 1)
    col = Color(
        (0x0E + (0x0B - 0x0E) * t) / 255,
        (0x80 + (0x61 - 0x80) * t) / 255,
        (0x74 + (0x5A - 0x74) * t) / 255,
    )
    c.setFillColor(col)
    c.rect(i * (W / steps), H - BAND_H, W / steps + 1, BAND_H, stroke=0, fill=1)

# The mark is lifted out of the shipped launcher icon rather than redrawn. A hand-drawn
# approximation was close but not the same shape, and a handout whose logo differs from the icon
# on the reader's home screen is doing the opposite of what a logo is for.
#
# The icon is a white glyph on a teal tile, so brightness is a clean mask: threshold it, crop to
# the glyph's own bounding box, and paint it white with a transparent background.
def brand_mark(cx, cy, height_pt):
    icon_path = pathlib.Path(__file__).resolve().parent.parent / "app" / "peertute_icon_playstore_512.png"
    icon = Image.open(icon_path).convert("RGB")
    mask = icon.convert("L").point(lambda v: 255 if v > 170 else 0)
    mask = mask.crop(mask.getbbox())
    glyph = Image.new("RGBA", mask.size, (255, 255, 255, 0))
    glyph.putalpha(mask)

    w_pt = height_pt * mask.width / mask.height
    c.drawImage(
        ImageReader(glyph),
        cx - w_pt / 2,
        cy - height_pt / 2,
        width=w_pt,
        height=height_pt,
        mask="auto",          # honour the alpha channel rather than compositing on black
    )

brand_mark(64, H - 54, 34)

c.setFillColor(WHITE)
c.setFont(BOLD, 30)
c.drawString(104, H - 58, "PeerTute")
c.setFont(REG, 12.5)
c.setFillColor(HexColor("#CFE9E4"))
c.drawString(106, H - 76, "Learn from your peers  ·  Peer tutoring on your campus")

c.setFont(BOLD, 11)
c.setFillColor(WHITE)
c.drawRightString(W - 44, H - 52, "QUICK START")
c.setFont(REG, 9.5)
c.setFillColor(HexColor("#CFE9E4"))
c.drawRightString(W - 44, H - 68, "peertute.app")

# ---------------------------------------------------------------- intro line
c.setFillColor(INK)
c.setFont(BOLD, 14)
c.drawString(44, H - 138, "Find a student who has already passed the course you're taking.")
c.setFillColor(INK_SOFT)
c.setFont(REG, 10.5)
c.drawString(44, H - 155, "Book a session, meet somewhere public on campus, and pay them directly. PeerTute takes no commission.")

# ---------------------------------------------------------------- cards
CARD_W = (W - 44 * 2 - 18) / 2
CARD_H = 200
LEFT, RIGHT = 44, 44 + CARD_W + 18
ROW1 = H - 175 - CARD_H
ROW2 = ROW1 - CARD_H - 16

def wrap(text, font, size, max_w):
    words, lines, cur = text.split(), [], ""
    for word in words:
        trial = word if not cur else cur + " " + word
        if pdfmetrics.stringWidth(trial, font, size) <= max_w:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines

def card(x, y, number, accent, title, subtitle, steps_list):
    c.setFillColor(WHITE)
    c.roundRect(x, y, CARD_W, CARD_H, 12, stroke=0, fill=1)
    c.setFillColor(accent)                      # accent rail
    c.roundRect(x, y, 5.5, CARD_H, 2.5, stroke=0, fill=1)
    c.setFillColor(accent)                      # numbered disc
    c.circle(x + 32, y + CARD_H - 30, 14, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont(BOLD, 15)
    c.drawCentredString(x + 32, y + CARD_H - 35, str(number))

    c.setFillColor(INK)
    c.setFont(BOLD, 13.5)
    c.drawString(x + 56, y + CARD_H - 34, title)
    c.setFillColor(INK_SOFT)
    c.setFont(REG, 9)
    c.drawString(x + 56, y + CARD_H - 47, subtitle)

    ty = y + CARD_H - 68
    for step in steps_list:
        c.setFillColor(accent)
        c.circle(x + 25, ty + 3.2, 2.6, stroke=0, fill=1)
        c.setFillColor(INK)
        c.setFont(REG, 9.6)
        for i, line in enumerate(wrap(step, REG, 9.6, CARD_W - 48)):
            c.drawString(x + 36, ty - i * 11.5, line)
            ty_last = i
        ty -= 11.5 * (ty_last + 1) + 5.5

card(LEFT, ROW1, 1, TEAL, "Find a tutor", "You need help with a course",
     ["Open Search and type your course, e.g. CS460 Internet Technology.",
      "Compare them by rating, price, and whether they're free right now.",
      "Tap Book, agree a place to meet and what you'll pay.",
      "Meet up, both tap Start, and the timer runs while you learn."])

card(RIGHT, ROW1, 2, HONEY, "Post a request", "Let tutors come to you",
     ["Tap Requests, describe what you're stuck on and set your budget.",
      "Tutors who teach that course reply, and a chat opens with each one.",
      "Pick whoever suits you and book them from the chat.",
      "Close the request once you've found someone."])

card(LEFT, ROW2, 3, OK, "Become a tutor", "You've passed a course others haven't",
     ["Profile, then Become a tutor.",
      "Choose the courses you can teach and set your hourly rate.",
      "Add your student ID and a result slip — proof you really passed it.",
      "You'll now appear when students search for those courses."])

card(RIGHT, ROW2, 4, TEAL_DARK, "Run a group session", "Teach several students at once",
     ["Tutor Home, then Create under Group sessions.",
      "Set the course, time, meeting spot, seats and price per student.",
      "Students join until seats run out; a discussion thread opens for everyone."])

# ---------------------------------------------------------------- the timer
TY = ROW2 - 100
c.setFillColor(OK_BG)
c.roundRect(44, TY, W - 88, 82, 12, stroke=0, fill=1)
c.setFillColor(OK)
c.setFont(BOLD, 12)
c.drawString(62, TY + 58, "The timer is what you pay for")
c.setFillColor(INK)
c.setFont(REG, 9.8)
c.drawString(62, TY + 39, "It only starts once you BOTH confirm you've met, and it stops when you both agree it's over.")
c.drawString(62, TY + 24, "Nobody is charged for time that didn't happen. When it ends, you pay your tutor directly and rate them.")

# ---------------------------------------------------------------- safety
SY = TY - 100
c.setFillColor(WARN_BG)
c.roundRect(44, SY, W - 88, 82, 12, stroke=0, fill=1)
c.setFillColor(WARN)
c.setFont(BOLD, 12)
c.drawString(62, SY + 58, "Meeting safely")
c.setFillColor(INK)
c.setFont(REG, 9.8)
c.drawString(62, SY + 39, "Always meet at a public spot on campus — the app suggests them. Every session has a Report button,")
c.drawString(62, SY + 24, "and the person you report is never told who reported them.")

# ---------------------------------------------------------------- footer
c.setFillColor(TEAL_DARK)
c.rect(0, 0, W, 30, stroke=0, fill=1)
c.setFillColor(WHITE)
c.setFont(REG, 9)
c.drawString(44, 11, "peertute.app  ·  support@peertute.app")
c.drawRightString(W - 44, 11, "Built in Kitwe by Funtiva Tech")

c.showPage()
c.save()
print("wrote PeerTute-Quick-Start.pdf")
