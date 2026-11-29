#!/usr/bin/env python3
"""Throwaway sample: IGOR wiring sheets for the pasted MPU-6050 plan, in the thrust-stand rev B style.

Wires, pins, step grouping, checks and the note come from IGOR's checker and planner output (out.json).
The page layout here is hand-arranged for this one plan; it is a design target, not IGOR code.
"""
import html, sys, os

W, H = 1123, 794
DX = 96  # shift of the whole drawing
FONT = "Inter, 'Helvetica Neue', Helvetica, Arial, 'Liberation Sans', sans-serif"
MONO = "'IBM Plex Mono', 'DejaVu Sans Mono', Menlo, Consolas, monospace"

COL = {"orange": "#e8891c", "black": "#1d1d1f", "yellow": "#e3b505", "blue": "#2b6fd6", "white": "#ffffff", "green": "#2f9e44"}
INK = "#1d1d1f"
MUTED = "#6b7280"
HALO = "#ffd43b"

# ---- geometry -----------------------------------------------------------
RAIL_Y = {"3V3": 228, "GND": 248}
RAIL_COL = {"3V3": "orange", "GND": "black"}
CUT_Y = 308
LANE = {"oled_sda": 266, "mpu_scl": 273, "mpu_sda": 280, "oled_scl": 287}
RAIL_X0, RAIL_X1 = 176 + DX, 806 + DX

MOD_TOP, MOD_BOT = 96, 166
BOARD_TOP, BOARD_BOT = 362, 488
BX0 = 330 + DX
TOP_PINS = ["D23", "D22", "TX0", "RX0", "D21", "D19", "D18", "D5", "TX2", "RX2", "D4", "D2", "D15", "GND", "3V3"]
BOT_PINS = ["EN", "VP", "VN", "D34", "D35", "D32", "D33", "D25", "D26", "D27", "D14", "D12", "D13", "GND", "VIN"]
def bx(i): return BX0 + 32 * i
def top(name): return bx(TOP_PINS.index(name))
def bot(name): return bx(BOT_PINS.index(name))

OLED_X0 = 200 + DX
OLED_PINS = ["VCC", "GND", "SCL", "SDA"]
MPU_X0 = 500 + DX
MPU_PINS = ["VCC", "GND", "SCL", "SDA", "XDA", "XCL", "AD0", "INT"]
def oled(p): return OLED_X0 + 26 * OLED_PINS.index(p)
def mpu(p): return MPU_X0 + 26 * MPU_PINS.index(p)

CH_Y = 553  # LED chain
R_A, R_B = 606 + DX, 660 + DX     # resistor leg ends
LED_A, LED_K = 694 + DX, 728 + DX  # LED leg ends

# ---- wires (from IGOR's checked plan; numbered in build order) -----------
def rail(x, y0, net): return [(x, y0), (x, RAIL_Y[net])]
def cut_x(net, i): return (top("D22") if net == "SCL" else top("D21")) + 18 * (i - 2)   # hole i of 0..4; the middle one sits over the board pin
def up(net): return [(cut_x(net, 2), BOARD_TOP), (cut_x(net, 2), CUT_Y)]
def via(x, lane, net, i): return [(x, MOD_BOT), (x, LANE[lane]), (cut_x(net, i), LANE[lane]), (cut_x(net, i), CUT_Y)]
WIRES = [
    # n, step, colour, from, to, jumper, path, badge(x,y)
    (1, 1, "orange", "Board 3V3", "+ rail", "F–M", rail(top("3V3"), BOARD_TOP, "3V3")),
    (2, 1, "black", "Board GND (by 3V3)", "− rail", "F–M", rail(top("GND"), BOARD_TOP, "GND")),
    (3, 1, "yellow", "Board D22", "column 10 (SCL)", "F–M", up("SCL")),
    (4, 1, "blue", "Board D21", "column 12 (SDA)", "F–M", up("SDA")),
    (5, 1, "orange", "OLED VCC", "+ rail", "F–M", rail(oled("VCC"), MOD_BOT, "3V3")),
    (6, 1, "black", "OLED GND", "− rail", "F–M", rail(oled("GND"), MOD_BOT, "GND")),
    (7, 1, "yellow", "OLED SCL", "column 10 (SCL)", "F–M", via(oled("SCL"), "oled_scl", "SCL", 0)),
    (8, 1, "blue", "OLED SDA", "column 12 (SDA)", "F–M", via(oled("SDA"), "oled_sda", "SDA", 0)),
    (9, 2, "white", "Board D26", "resistor, either leg", "F–F", [(bot("D26"), BOARD_BOT), (bot("D26"), CH_Y), (R_A, CH_Y)]),
    (10, 2, "green", "resistor, other leg", "LED long leg (+)", "F–F", [(R_B, CH_Y), (LED_A, CH_Y)]),
    (11, 2, "black", "LED short leg (−)", "Board GND (by VIN)", "F–F", [(LED_K, CH_Y), (bot("GND"), CH_Y), (bot("GND"), BOARD_BOT)]),
    (12, 3, "orange", "MPU-6050 VCC", "+ rail", "F–M", rail(mpu("VCC"), MOD_BOT, "3V3")),
    (13, 3, "black", "MPU-6050 GND", "− rail", "F–M", rail(mpu("GND"), MOD_BOT, "GND")),
    (14, 3, "yellow", "MPU-6050 SCL", "column 10 (SCL)", "F–M", via(mpu("SCL"), "mpu_scl", "SCL", 4)),
    (15, 3, "blue", "MPU-6050 SDA", "column 12 (SDA)", "F–M", via(mpu("SDA"), "mpu_sda", "SDA", 4)),
    (16, 3, "black", "MPU-6050 AD0", "− rail", "F–M", rail(mpu("AD0"), MOD_BOT, "GND")),
]

STEPS = {
    1: dict(title="Power rails and display", sub="3.3 V and GND go to the rails, the two I2C lines to columns 10 and 12. The OLED joins them. Wires 1 to 8.",
            before=["USB unplugged while you move wires.",
                    "Read your display's header: <b>VCC GND SCL SDA</b>, left to right. If it starts with GND, stop and pick the other version.",
                    "Meter on beep: <b>+ rail ↔ − rail stays silent</b>.",
                    "Beep: OLED GND ↔ board GND. Beep: OLED VCC ↔ board 3V3."],
            works=["Plug in USB and run IGOR's self-test.",
                   "The display shows <b>a clean border with the word IGOR</b> in the middle.",
                   "Nothing on screen = VCC and GND swapped (the other display version), or SDA and SCL swapped."]),
    2: dict(title="LED and resistor", sub="D26 to the 220 Ω resistor, to the LED, to ground. Wires 9 to 11.",
            before=["USB unplugged.",
                    "LED <b>long leg toward the resistor</b>, short leg to GND.",
                    "Beep: either resistor leg ↔ board D26.",
                    "IGOR's note: with 220 Ω this green LED can be dim. Safe to build."],
            works=["Plug in USB and run the self-test.",
                   "<b>The LED blinks three times.</b>",
                   "Stays dark = LED the wrong way round."]),
    3: dict(title="MPU-6050", sub="The motion sensor shares the rails and the two columns with the display. Wires 12 to 16.",
            before=["USB unplugged.",
                    "<b>XDA, XCL and INT stay empty.</b>",
                    "Beep: MPU GND ↔ board GND. Beep: MPU VCC ↔ board 3V3.",
                    "Meter on beep: + rail ↔ − rail still silent."],
            works=["Plug in USB and run the self-test: the MPU-6050 answers with ID 0x68. No answer = SDA and SCL swapped, or no power.",
                   "The display shows AX, AY, AZ and temperature; they change when you tilt the sensor.",
                   "The LED turns on when Z goes above 1.5 g."]),
}

def esc(s): return html.escape(s, quote=False)

# ---- drawing helpers -----------------------------------------------------
def text(x, y, s, size=10, weight=400, fill=INK, anchor="start", font=FONT, extra=""):
    return f'<text x="{x}" y="{y}" font-family="{font}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}" {extra}>{s}</text>'

def badge(x, y, n, colour, dim=False):
    c = COL[colour]
    fg = "#111" if colour in ("yellow", "white") else "#fff"
    stroke = "#111" if colour == "white" else "none"
    op = ' opacity="0.25"' if dim else ""
    return (f'<g{op}><circle cx="{x}" cy="{y}" r="8.2" fill="{c}" stroke="{stroke}" stroke-width="1"/>'
            + text(x, y + 3.3, str(n), 8.6, 700, fg, "middle") + "</g>")

def wire_path(pts):
    return "M" + " L".join(f"{x},{y}" for x, y in pts)

def wire(w, active, dimmed):
    n, step, colour, a, b, jumper, pts = w
    d = wire_path(pts)
    c = COL[colour]
    if dimmed:
        tint = "#c9c9c9" if colour in ("white", "black") else c
        return f'<path d="{d}" fill="none" stroke="{tint}" stroke-width="2.4" stroke-linejoin="round" opacity="0.28"/>'
    out = [f'<path d="{d}" fill="none" stroke="#fff" stroke-width="7" stroke-linejoin="round"/>']
    if colour == "white":
        out.append(f'<path d="{d}" fill="none" stroke="#111" stroke-width="4.4" stroke-linejoin="round"/>')
        out.append(f'<path d="{d}" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>')
    else:
        out.append(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="3.2" stroke-linejoin="round"/>')
    return "".join(out)

def ends(w, active):
    """Dots at both ends; yellow halo when this step's."""
    n, step, colour, a, b, jumper, pts = w
    c = COL[colour] if colour != "white" else "#111"
    out = []
    for (x, y) in (pts[0], pts[-1]):
        if active:
            out.append(f'<circle cx="{x}" cy="{y}" r="8.5" fill="{HALO}" stroke="#b58900" stroke-width="0.8"/>')
        out.append(f'<circle cx="{x}" cy="{y}" r="3.6" fill="#fff" stroke="{c}" stroke-width="2"/>')
    return "".join(out)

def badge_pos(w):
    n, step, colour, a, b, jumper, pts = w
    (x0, y0), (x1, y1) = pts[0], pts[1]
    if n == 9: return (x0, y0 + 26)
    if n == 10: return ((pts[0][0] + pts[-1][0]) / 2, CH_Y - 14)
    if n == 11: return (pts[-1][0], BOARD_BOT + 26)
    if y0 == MOD_BOT: return (x0, MOD_BOT + 22)
    return (x0, BOARD_TOP - 20)

def rails(active_nets, dim_all=False):
    out = []
    lx = RAIL_X0 - 150
    out.append(text(lx, 232, "YOUR BREADBOARD", 8.5, 700, INK, extra='letter-spacing="1.1"'))
    out.append(text(lx, 246, "Only the pieces this build", 8.2, 400, MUTED))
    out.append(text(lx, 257, "uses are drawn: one pair of", 8.2, 400, MUTED))
    out.append(text(lx, 268, "rails and two columns.", 8.2, 400, MUTED))
    # rail pair, as on the board: red line by +, blue line by -
    x0, x1 = RAIL_X0, RAIL_X1
    out.append(f'<rect x="{x0}" y="212" width="{x1-x0}" height="52" rx="6" fill="#f4f0e3" stroke="#cfc8b4" stroke-width="1"/>')
    out.append(f'<line x1="{x0+12}" y1="219" x2="{x1-12}" y2="219" stroke="#e03131" stroke-width="1.4"/>')
    out.append(f'<line x1="{x0+12}" y1="257" x2="{x1-12}" y2="257" stroke="#1c7ed6" stroke-width="1.4"/>')
    for y in (RAIL_Y["3V3"], RAIL_Y["GND"]):
        x = x0 + 20
        k = 0
        while x < x1 - 16:
            out.append(f'<rect x="{x-1.6}" y="{y-1.6}" width="3.2" height="3.2" rx="0.6" fill="#8d8672"/>')
            k += 1
            x += 12 if k % 5 else 22
    out.append(text(x1 + 8, RAIL_Y["3V3"] + 3, "+ rail · 3.3 V", 8.4, 700, "#c92a2a"))
    out.append(text(x1 + 8, RAIL_Y["GND"] + 3, "− rail · GND", 8.4, 700, "#1864ab"))
    # two five-hole columns
    for net, col, name in (("SCL", "yellow", "column 10"), ("SDA", "blue", "column 12")):
        cx0, cx1 = cut_x(net, 0), cut_x(net, 4)
        out.append(f'<rect x="{cx0-10}" y="{CUT_Y-9}" width="{cx1-cx0+20}" height="18" rx="5" fill="#f4f0e3" stroke="{COL[col]}" stroke-width="1.3"/>')
        for i in range(5):
            out.append(f'<rect x="{cut_x(net,i)-1.6}" y="{CUT_Y-1.6}" width="3.2" height="3.2" rx="0.6" fill="#8d8672"/>')
        if net == "SCL":
            out.append(text(cx0 - 16, CUT_Y - 1, f"{name} · SCL", 8.4, 700, INK, "end"))
            out.append(text(cx0 - 16, CUT_Y + 9, "rows a to e, all joined", 7.4, 400, MUTED, "end"))
        else:
            out.append(text(cx1 + 16, CUT_Y - 1, f"{name} · SDA", 8.4, 700, INK))
            out.append(text(cx1 + 16, CUT_Y + 9, "rows a to e, all joined", 7.4, 400, MUTED))
    return "".join(out)

def module(x0, pins, name, sub, fill, used, screen=False):
    w = 26 * (len(pins) - 1) + 44
    x = x0 - 22
    out = [f'<rect x="{x}" y="{MOD_TOP}" width="{w}" height="{MOD_BOT-MOD_TOP}" rx="7" fill="{fill}"/>']
    if screen:
        out.append(f'<rect x="{x+10}" y="{MOD_TOP+8}" width="{w-20}" height="30" rx="3" fill="#0a0f14" stroke="#4b6584" stroke-width="0.8"/>')
        out.append(text(x + w / 2, MOD_TOP + 27, name, 10, 700, "#9fd3ff", "middle"))
    else:
        out.append(text(x + w / 2, MOD_TOP + 22, name, 11.5, 700, "#fff", "middle"))
        out.append(text(x + w / 2, MOD_TOP + 34, sub, 7.6, 400, "#dbe6ff", "middle"))
    for i, p in enumerate(pins):
        px = x0 + 26 * i
        on = p in used
        out.append(f'<rect x="{px-4}" y="{MOD_BOT-7}" width="8" height="8" rx="1.5" fill="{"#f1c40f" if on else "#8b96a8"}"/>')
        out.append(text(px, MOD_BOT - 12, p, 7.2, 700 if on else 500, "#fff" if on else "#b7c0cf", "middle", MONO))
    if screen:
        out.append(text(x + w / 2, MOD_TOP - 6, sub, 7.6, 400, MUTED, "middle"))
    return "".join(out)

def board(used_top, used_bot):
    x0, x1 = BX0 - 30, bx(14) + 46
    out = [f'<rect x="{x0}" y="{BOARD_TOP}" width="{x1-x0}" height="{BOARD_BOT-BOARD_TOP}" rx="8" fill="#18233f"/>']
    # antenna end (left), ESP32 can, USB (right)
    out.append(f'<path d="M{x0+10},{BOARD_TOP+44} v40 M{x0+10},{BOARD_TOP+44} h8 v40 h8 v-40 h8 v40" fill="none" stroke="#d4a017" stroke-width="1.6"/>')
    out.append(text(x0 + 22, BOARD_TOP + 98, "antenna", 6.4, 500, "#9aa6c4", "middle"))
    out.append(f'<rect x="{x0+50}" y="{BOARD_TOP+38}" width="150" height="52" rx="3" fill="#b9bec9"/>')
    out.append(text(x0 + 125, BOARD_TOP + 62, "ESP32", 12, 700, "#2b3245", "middle"))
    out.append(text(x0 + 125, BOARD_TOP + 76, "WROOM-32", 7, 500, "#4a5266", "middle"))
    out.append(text((x0 + x1) / 2 + 60, BOARD_TOP + 60, "ESP32 DevKit V1 · 30 pin", 10.5, 700, "#dfe6f7", "middle"))
    out.append(text((x0 + x1) / 2 + 60, BOARD_TOP + 74, "pin names exactly as printed on the board", 7.6, 400, "#9aa6c4", "middle"))
    out.append(f'<rect x="{x1-6}" y="{BOARD_TOP+46}" width="26" height="34" rx="3" fill="#c9ccd3" stroke="#6b7280" stroke-width="0.8"/>')
    out.append(text(x1 + 26, BOARD_TOP + 66, "USB", 8, 700, MUTED))
    for i, p in enumerate(TOP_PINS):
        on = p in used_top
        out.append(f'<rect x="{bx(i)-4.5}" y="{BOARD_TOP-1}" width="9" height="9" rx="1.5" fill="{"#f1c40f" if on else "#7f8aa3"}"/>')
        out.append(text(bx(i), BOARD_TOP + 20, p, 7.6, 700 if on else 500, "#fff" if on else "#8f9bb8", "middle", MONO))
    for i, p in enumerate(BOT_PINS):
        on = p in used_bot
        never = p == "VIN"
        out.append(f'<rect x="{bx(i)-4.5}" y="{BOARD_BOT-8}" width="9" height="9" rx="1.5" fill="{"#f1c40f" if on else ("#e03131" if never else "#7f8aa3")}"/>')
        out.append(text(bx(i), BOARD_BOT - 13, p, 7.6, 700 if (on or never) else 500, "#ff8787" if never else ("#fff" if on else "#8f9bb8"), "middle", MONO))
    out.append(text(bx(14) + 22, BOARD_BOT + 14, "VIN (5 V): nothing here", 7.6, 700, "#c92a2a", "start"))
    return "".join(out)

def led_chain(dim):
    op = ' opacity="0.3"' if dim else ""
    y = CH_Y
    out = [f"<g{op}>"]
    # resistor: legs + body with bands
    out.append(f'<line x1="{R_A}" y1="{y}" x2="{R_B}" y2="{y}" stroke="#8a8f98" stroke-width="1.6"/>')
    out.append(f'<rect x="{R_A+12}" y="{y-6}" width="{R_B-R_A-24}" height="12" rx="5" fill="#e6c98a" stroke="#a07d3a" stroke-width="0.8"/>')
    for i, c in enumerate(["#d00000", "#d00000", "#6b3f1d"]):
        out.append(f'<rect x="{R_A+18+i*6}" y="{y-6}" width="2.6" height="12" fill="{c}"/>')
    out.append(text((R_A + R_B) / 2, y + 20, "220 Ω", 8.2, 700, INK, "middle"))
    # LED: legs + dome
    cx = (LED_A + LED_K) / 2
    out.append(f'<line x1="{LED_A}" y1="{y}" x2="{LED_K}" y2="{y}" stroke="#8a8f98" stroke-width="1.6"/>')
    out.append(f'<circle cx="{cx}" cy="{y}" r="9" fill="#51cf66" stroke="#2b8a3e" stroke-width="1"/>')
    out.append(text(LED_A + 1, y + 20, "long +", 7.4, 700, INK, "middle"))
    out.append(text(LED_K + 2, y + 20, "short −", 7.4, 700, INK, "middle"))
    out.append(text(cx, y - 15, "LED", 8.2, 700, INK, "middle"))
    out.append("</g>")
    return "".join(out)

def diagram(step=None):
    """step=None: everything in full colour. Else: that step bright, the rest dimmed."""
    used_top = {"3V3", "GND", "D22", "D21"}
    used_bot = {"D26", "GND"}
    out = [rails(None)]
    out.append(module(OLED_X0, OLED_PINS, "OLED", "SSD1306 · 0.96 in · I2C", "#22303f", set(OLED_PINS), screen=True))
    out.append(module(MPU_X0, MPU_PINS, "MPU-6050", "GY-521 motion sensor", "#2456a6", {"VCC", "GND", "SCL", "SDA", "AD0"}))
    out.append(text(mpu("XCL"), MOD_BOT + 13, "XDA · XCL · INT: leave empty", 7.2, 600, MUTED, "middle") if False else "")
    out.append(board(used_top, used_bot))
    out.append(led_chain(step not in (None, 2)))
    dims = [w for w in WIRES if step is not None and w[1] != step]
    acts = [w for w in WIRES if step is None or w[1] == step]
    for w in dims: out.append(wire(w, False, True))
    for w in acts: out.append(wire(w, True, False))
    for w in acts: out.append(ends(w, step is not None))
    for w in acts:
        x, y = badge_pos(w)
        out.append(badge(x, y, w[0], w[2]))
    return "".join(out)

def header(title, sub, page, pages, step=None):
    out = [f'<rect width="{W}" height="{H}" fill="#fff"/>']
    out.append(text(32, 40, "IGOR · MPU-6050 DATA LOGGER · WIRING SHEETS", 8.6, 700, "#4b5563", extra='letter-spacing="1.3"'))
    out.append(text(W - 32, 40, f"Sample · checked plan · page {page}/{pages}", 8.6, 400, "#4b5563", "end"))
    if step is None:
        out.append(text(W / 2, 42, title, 17, 700, INK, "middle"))
    else:
        tw = 7.9 * len(title) + 8
        x0 = W / 2 - (tw + 66) / 2
        out.append(f'<rect x="{x0}" y="27" width="58" height="20" rx="5" fill="{INK}"/>')
        out.append(text(x0 + 29, 41, f"STEP {step}/3", 10, 700, "#fff", "middle"))
        out.append(text(x0 + 66, 42, title, 17, 700, INK))
    out.append(f'<line x1="32" y1="56" x2="{W-32}" y2="56" stroke="{INK}" stroke-width="0.8"/>')
    out.append(text(W / 2, 72, sub, 10, 400, "#374151", "middle"))
    return "".join(out)

def box(x, y, w, h, title, body):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="#fff" stroke="#c9ccd3" stroke-width="1"/>'
            + text(x + 12, y + 18, title, 8.6, 700, "#374151", extra='letter-spacing="1.3"') + body)

def bullets(x, y, w, items, size=9.3, lh=12.2):
    """Bullets as HTML in a foreignObject so text wraps."""
    lis = "".join(f"<li>{i}</li>" for i in items)
    return (f'<foreignObject x="{x}" y="{y}" width="{w}" height="170"><div xmlns="http://www.w3.org/1999/xhtml" '
            f'style="font-family:{FONT};font-size:{size}px;line-height:{lh}px;color:{INK}">'
            f'<ul style="margin:0;padding-left:14px">{lis}</ul></div></foreignObject>')

def wire_rows(x, y, w, wires, cols=2):
    out = []
    per = (len(wires) + cols - 1) // cols
    cw = w / cols
    for i, wr in enumerate(wires):
        n, step, colour, a, b, jumper, pts = wr
        cx = x + (i // per) * cw
        cy = y + (i % per) * 17.5
        out.append(badge(cx + 9, cy, n, colour))
        out.append(text(cx + 24, cy + 3.2, f"{esc(a)} → {esc(b)}", 9.2, 400, INK))
        c = COL[colour]
        st = ' stroke="#111" stroke-width="0.8"' if colour == "white" else ""
        out.append(f'<rect x="{cx+cw-62}" y="{cy-2.5}" width="18" height="5" rx="2.5" fill="{c}"{st}/>')
        out.append(text(cx + cw - 38, cy + 3.2, jumper, 8, 600, MUTED, font=MONO))
        if i % per != per - 1:
            out.append(f'<line x1="{cx+2}" y1="{cy+9}" x2="{cx+cw-14}" y2="{cy+9}" stroke="#e5e7eb" stroke-width="0.7"/>')
    return "".join(out)

def svg(body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">{body}</svg>'

BOX_Y, BOX_H = 602, 168

def page_overview(pages):
    b = header("Everything on one page", "Checked by IGOR: nothing dangerous found · 1 note: with 220 Ω the green LED can be dim · every part runs on 3.3 V", 1, pages)
    b += diagram(None)
    how = ["<b>Dot</b> = the wire ends there.",
           "A wire that crosses a rail or another wire <b>without a dot</b> is not joined to it.",
           "<b>Numbers</b> = build order, and the row in the wire list (last page).",
           "<b>Rails and columns</b> are pieces of your breadboard. Every hole along a rail is joined; so are the five holes of a column.",
           "<b>Yellow</b> on step pages = the ends you wire in that step.",
           "<b>F–M / F–F</b> = the jumper wire to use."]
    b += box(32, BOX_Y, 390, BOX_H, "HOW TO READ IT", bullets(40, BOX_Y + 26, 372, how))
    cols = [("orange", "3.3 V"), ("black", "GND"), ("yellow", "SCL (I2C clock)"), ("blue", "SDA (I2C data)"), ("white", "D26 to resistor"), ("green", "resistor to LED")]
    cb = ""
    for i, (c, lab) in enumerate(cols):
        cx = 446 + (i // 3) * 150
        cy = BOX_Y + 36 + (i % 3) * 16
        st = ' stroke="#111" stroke-width="0.8"' if c == "white" else ""
        cb += f'<rect x="{cx}" y="{cy-4}" width="24" height="6" rx="3" fill="{COL[c]}"{st}/>' + text(cx + 32, cy + 2.5, lab, 9.2)
    cb += text(446, BOX_Y + 98, "YOU NEED", 8.6, 700, "#374151", extra='letter-spacing="1.3"')
    cb += bullets(440, BOX_Y + 104, 300, ["13 F–M and 3 F–F jumper wires", "A breadboard, a multimeter, a USB cable"])
    b += box(434, BOX_Y, 318, BOX_H, "WIRE COLOURS", cb)
    rules = ["USB unplugged while you move wires.",
             "One step at a time: wire it, check it, then the next.",
             "<b>Nothing goes to VIN.</b> Every part here runs on 3.3 V.",
             "XDA, XCL and INT on the MPU-6050 stay empty.",
             "Part data comes from datasheets and is not hand-checked yet, so read the labels on your own parts."]
    b += box(764, BOX_Y, 327, BOX_H, "RULES", bullets(772, BOX_Y + 26, 310, rules))
    return svg(b)

def page_step(step, page, pages):
    s = STEPS[step]
    b = header(s["title"], s["sub"], page, pages, step)
    b += diagram(step)
    ws = [w for w in WIRES if w[1] == step]
    b += box(32, BOX_Y, 548, BOX_H, "WIRES IN THIS STEP", wire_rows(44, BOX_Y + 38, 530, ws))
    b += box(592, BOX_Y, 252, BOX_H, "BEFORE YOU POWER", bullets(598, BOX_Y + 26, 238, s["before"]))
    b += box(856, BOX_Y, 235, BOX_H, "CHECK IT WORKS", bullets(862, BOX_Y + 26, 222, s["works"]))
    return svg(b)

def page_list(page, pages):
    b = header("Wire list · tick each wire as you plug it in", "The same 16 wires as the drawings, in build order.", page, pages)
    y0 = 104
    b += text(40, y0 - 10, "", 8)
    for col, (hx, lab) in enumerate([(40, "#"), (86, "FROM"), (262, "TO"), (430, "JUMPER"), (492, "STEP")]):
        b += text(hx, y0, lab, 8, 700, MUTED, extra='letter-spacing="1"')
    b += f'<line x1="32" y1="{y0+7}" x2="560" y2="{y0+7}" stroke="{INK}" stroke-width="0.7"/>'
    for i, wr in enumerate(WIRES):
        n, step, colour, a, bb, jumper, pts = wr
        y = y0 + 26 + i * 25.5
        b += f'<rect x="38" y="{y-9}" width="12" height="12" rx="2" fill="#fff" stroke="{INK}" stroke-width="1.1"/>'
        b += badge(66, y - 3, n, colour)
        b += text(86, y, esc(a), 10, 600) + text(262, y, esc(bb), 10) + text(430, y, jumper, 9, 600, MUTED, font=MONO) + text(500, y, str(step), 10, 400, MUTED)
        b += f'<line x1="32" y1="{y+9}" x2="560" y2="{y+9}" stroke="#e5e7eb" stroke-width="0.7"/>'
    # right column: for your coding AI
    x = 596
    contract = ["IGOR checked plan · ESP32 DevKit V1 (30 pin) · USB power · no Wi-Fi",
                "I2C bus: SDA=GPIO21 SCL=GPIO22, 3.3 V",
                "  U1  MPU-6050 (GY-521)  addr 0x68 (AD0=GND)",
                "  DS1 SSD1306 OLED 128x64  header VCC GND SCL SDA",
                "LED1 green, active high on GPIO26 through 220R to GND",
                "Unused on U1: XDA XCL INT.  Nothing on VIN.",
                "Behaviour: sample every 200 ms; log to USB serial;",
                "  OLED lines: AX AY / AZ g / GZ dps / Temp C;",
                "  LED on while accel Z > 1.5 g, else off."]
    body = text(x + 12, 132, "Paste this into Claude, Kiro or ChatGPT and ask for the firmware.", 9.2, 400, "#374151")
    body += f'<rect x="{x+12}" y="142" width="472" height="{len(contract)*14+16}" rx="6" fill="#f6f7f9" stroke="#e1e4ea"/>'
    for i, ln in enumerate(contract):
        body += text(x + 22, 160 + i * 14, esc(ln), 8.6, 500, INK, font=MONO, extra='xml:space="preserve"')
    b += box(x, 96, 496, 204, "FOR YOUR CODING AI · THE SAME PLAN IN 9 LINES", body)
    never = ["<b>VIN</b>: never. It is 5 V.",
             "<b>D26</b> is the only signal pin besides the two I2C pins.",
             "The + rail and the − rail must never touch: check with the meter before every power-up.",
             "If you move a part to another pin, paste the plan into IGOR again. These sheets only match this plan."]
    b += box(x, 314, 496, 132, "NEVER", bullets(x + 8, 340, 478, never, 9.6, 13))
    src = ["Wires, pins, steps, checks and the LED note: IGOR's checker and planner output for the plan you pasted.",
           "Page layout: drawn by a throwaway script for this one plan. IGOR does not draw this page yet."]
    b += box(x, 460, 496, 96, "WHERE THIS SAMPLE CAME FROM", bullets(x + 8, 486, 478, src, 9.6, 13))
    return svg(b)

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "pages"
    os.makedirs(out, exist_ok=True)
    pages = [page_overview(5), page_step(1, 2, 5), page_step(2, 3, 5), page_step(3, 4, 5), page_list(5, 5)]
    for i, p in enumerate(pages, 1):
        open(f"{out}/page{i}.svg", "w").write(p)
    print(len(pages), "pages")
