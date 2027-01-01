#!/usr/bin/env python3
"""合成ホーム画面スクショを作って検出テストに使う。"""
import json, math, os, random
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.dirname(os.path.abspath(__file__))
random.seed(7)

COLORS = [
    (46, 204, 113), (52, 152, 219), (231, 76, 60), (241, 196, 15),
    (155, 89, 182), (26, 188, 156), (230, 126, 34), (52, 73, 94),
    (255, 255, 255), (20, 20, 25), (255, 105, 180), (0, 191, 255),
    (124, 252, 0), (255, 215, 0), (138, 43, 226), (255, 69, 0),
    (0, 128, 128), (220, 20, 60), (65, 105, 225), (34, 139, 34),
    (255, 140, 0), (75, 0, 130), (0, 206, 209), (199, 21, 133),
    (240, 240, 245), (30, 30, 40), (255, 99, 71), (60, 179, 113),
    (100, 149, 237), (218, 165, 32),
]
GLYPHS = "ABCDEFGHJKLMNPRSTUVXYZあいうえおかきくけこさしすせそたちつてと"

def font(size):
    for p in ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
              "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"]:
        if os.path.exists(p):
            try: return ImageFont.truetype(p, size)
            except Exception: pass
    return ImageFont.load_default()

def draw_icon(d, cx, cy, s, idx, badge=False):
    x0, y0, x1, y1 = cx - s/2, cy - s/2, cx + s/2, cy + s/2
    col = COLORS[idx % len(COLORS)]
    d.rounded_rectangle([x0, y0, x1, y1], radius=s*0.24, fill=col)
    # 中の模様（記号っぽい形）
    fg = (255, 255, 255) if sum(col) < 560 else (40, 40, 60)
    kind = idx % 4
    r = s * 0.24
    if kind == 0:
        d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=fg)
    elif kind == 1:
        d.polygon([(cx, cy-r*1.2), (cx+r*1.1, cy+r), (cx-r*1.1, cy+r)], fill=fg)
    elif kind == 2:
        f = font(int(s*0.52))
        ch = GLYPHS[idx % len(GLYPHS)]
        d.text((cx, cy), ch, font=f, fill=fg, anchor="mm")
    else:
        d.rounded_rectangle([cx-r, cy-r*0.55, cx+r, cy+r*0.55], radius=r*0.4, fill=fg)
        d.ellipse([cx-r*0.35, cy-r*0.35, cx+r*0.35, cy+r*0.35], fill=col)
    if badge:
        br = s * 0.17
        bx, by = x1 - br*0.25, y0 + br*0.25
        d.ellipse([bx-br, by-br, bx+br, by+br], fill=(255, 40, 55))
        d.text((bx, by), "3", font=font(int(br*1.25)), fill=(255,255,255), anchor="mm")

def label(d, cx, y, text, fill=(255,255,255)):
    d.text((cx, y), text, font=font(34), fill=fill, anchor="ma",
           stroke_width=2, stroke_fill=(0,0,0))

def save(img, name, expected):
    img.save(os.path.join(OUT, name + ".png"))
    rgba = img.convert("RGBA")
    with open(os.path.join(OUT, name + ".rgba"), "wb") as f:
        f.write(rgba.tobytes())
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump({"width": img.width, "height": img.height, "expected": expected}, f)
    print(name, img.size, "expected", len(expected))

def gradient(w, h, top, bottom):
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bottom[i]-top[i])*t) for i in range(3)))
    return img

# 1) iPhone風・暗い壁紙・4列x6行+ドック・空き1・バッジ2
def iphone_dark():
    W, H = 1125, 2436
    img = gradient(W, H, (24, 28, 84), (74, 24, 96))
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(26):
        x, y, r = random.uniform(0, W), random.uniform(0, H), random.uniform(60, 300)
        d.ellipse([x-r, y-r, x+r, y+r], fill=(120, 160, 255, 26))
    d.text((70, 54), "9:41", font=font(44), fill=(255,255,255))
    s, pitch_x, pitch_y = 180, 281, 302
    x0, y0 = 146, 352
    expected, idx = [], 0
    for r in range(6):
        for c in range(4):
            if r == 4 and c == 2:
                idx += 1; continue  # 空きスロット
            cx, cy = x0 + c*pitch_x, y0 + r*pitch_y
            draw_icon(d, cx, cy, s, idx, badge=(idx in (3, 10)))
            label(d, cx, cy + s/2 + 14, f"App{idx+1}")
            expected.append([cx, cy, s]); idx += 1
    d.rounded_rectangle([26, 2096, W-26, 2380], radius=64, fill=(255,255,255,52))
    for c in range(4):
        cx, cy = x0 + c*pitch_x, 2238
        draw_icon(d, cx, cy, s, idx); expected.append([cx, cy, s]); idx += 1
    save(img, "iphone_dark", expected)

# 2) 明るい写真風壁紙・ウィジェット・白アイコン混じり・空き多め
def iphone_light_widget():
    W, H = 1170, 2532
    img = gradient(W, H, (198, 226, 245), (250, 232, 205))
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(90):  # 写真っぽい模様
        x, y = random.uniform(0, W), random.uniform(0, H)
        r = random.uniform(24, 170)
        col = random.choice([(255,180,150),(150,200,160),(170,190,240),(245,215,170),(210,180,225)])
        d.ellipse([x-r, y-r*0.7, x+r, y+r*0.7], fill=col + (90,))
    d.text((70, 54), "12:30", font=font(44), fill=(30,30,40))
    s, pitch_x, pitch_y = 186, 292, 312
    x0, y0 = 152, 380
    # 4x2ウィジェット
    d.rounded_rectangle([x0-s/2, y0-s/2, x0+3*pitch_x+s/2, y0+pitch_y+s/2+40],
                        radius=52, fill=(255,255,255,225))
    d.text((x0, y0), "Calendar", font=font(54), fill=(40,40,60))
    d.text((x0, y0+110), "12:30  Meeting", font=font(44), fill=(90,90,110))
    expected, idx = [], 4
    for r in range(2, 6):
        for c in range(4):
            if (r, c) in [(5, 1), (5, 2), (5, 3)]:
                idx += 1; continue
            cx, cy = x0 + c*pitch_x, y0 + r*pitch_y
            draw_icon(d, cx, cy, s, idx, badge=(idx == 9))
            label(d, cx, cy + s/2 + 14, f"App{idx+1}", fill=(35,35,45))
            expected.append([cx, cy, s]); idx += 1
    d.rounded_rectangle([26, 2180, W-26, 2470], radius=64, fill=(255,255,255,90))
    for c in range(4):
        cx, cy = x0 + c*pitch_x, 2325
        draw_icon(d, cx, cy, s, idx); expected.append([cx, cy, s]); idx += 1
    save(img, "iphone_light_widget", expected)

# 3) Android風・5列
def android5():
    W, H = 1080, 2400
    img = gradient(W, H, (16, 60, 52), (10, 32, 64))
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(40):
        x, y, r = random.uniform(0, W), random.uniform(0, H), random.uniform(40, 220)
        d.ellipse([x-r, y-r, x+r, y+r], fill=(140, 255, 210, 20))
    s, pitch_x, pitch_y = 148, 216, 322
    x0, y0 = 108, 330
    expected, idx = [], 0
    for r in range(5):
        for c in range(5):
            if (r, c) == (4, 4):
                idx += 1; continue
            cx, cy = x0 + c*pitch_x, y0 + r*pitch_y
            draw_icon(d, cx, cy, s, idx, badge=(idx == 6))
            label(d, cx, cy + s/2 + 12, f"App{idx+1}")
            expected.append([cx, cy, s]); idx += 1
    for c in range(5):
        cx, cy = x0 + c*pitch_x, 2210
        draw_icon(d, cx, cy, s, idx); expected.append([cx, cy, s]); idx += 1
    save(img, "android5", expected)

# 4) アイコンなし（認識失敗になるべき）
def no_icons():
    W, H = 1125, 2436
    img = gradient(W, H, (240, 200, 170), (170, 200, 240))
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(60):
        x, y, r = random.uniform(0, W), random.uniform(0, H), random.uniform(50, 260)
        d.ellipse([x-r, y-r, x+r, y+r], fill=(255,255,255,40))
    d.text((W/2, H/2), "Hello", font=font(120), fill=(60,60,80), anchor="mm")
    save(img, "no_icons", [])

# 5) アイコン4個だけのミニマル画面
def few_icons():
    W, H = 1125, 2436
    img = gradient(W, H, (30, 30, 44), (52, 40, 80))
    d = ImageDraw.Draw(img, "RGBA")
    s, pitch_x, pitch_y = 180, 281, 302
    x0, y0 = 146, 352
    expected = []
    for i, (r, c) in enumerate([(0,0), (0,1), (1,0), (1,1)]):
        cx, cy = x0 + c*pitch_x, y0 + r*pitch_y
        draw_icon(d, cx, cy, s, i)
        label(d, cx, cy + s/2 + 14, f"App{i+1}")
        expected.append([cx, cy, s])
    save(img, "few_icons", expected)


# 6) iOSダークモード風・黒壁紙・暗い灰色地アイコン・ドック
def ios_dark():
    W, H = 1125, 2436
    img = Image.new("RGB", (W, H), (0, 0, 0))
    d = ImageDraw.Draw(img)
    glyph_cols = [(255,255,255),(255,140,0),(60,220,120),(120,200,255),
                  (255,90,120),(255,210,60),(180,140,255),(80,230,230)]
    s, px, py = 196, 281, 310
    x0, y0 = 146, 360
    expected, idx = [], 0
    for r in range(6):
        for c in range(4):
            cx, cy = x0 + c*px, y0 + r*py
            if idx % 4 == 3:
                bg = [(40,200,90),(240,240,245),(230,60,60),(250,190,40)][(idx//4) % 4]
            else:
                bg = (26, 26, 30)
            d.rounded_rectangle([cx-s/2, cy-s/2, cx+s/2, cy+s/2], radius=s*0.24, fill=bg)
            col = glyph_cols[idx % len(glyph_cols)]
            if sum(bg) > 560: col = (50, 50, 70)
            rr = s * 0.26
            if idx % 3 == 0:
                d.ellipse([cx-rr, cy-rr, cx+rr, cy+rr], fill=col)
            elif idx % 3 == 1:
                d.polygon([(cx, cy-rr*1.2), (cx+rr*1.1, cy+rr), (cx-rr*1.1, cy+rr)], fill=col)
            else:
                d.text((cx, cy), chr(65 + idx % 26), font=font(int(s*0.55)), fill=col, anchor="mm")
            if idx == 10:
                br = 32; bx, by = cx + s/2 - 6, cy - s/2 + 6
                d.ellipse([bx-br, by-br, bx+br, by+br], fill=(255,40,55))
                d.text((bx, by), "1", font=font(40), fill=(255,255,255), anchor="mm")
            d.text((cx, cy + s/2 + 16), f"App{idx+1}", font=font(36), fill=(255,255,255), anchor="ma")
            expected.append([cx, cy, s]); idx += 1
    d.rounded_rectangle([26, 2096, W-26, 2380], radius=64, fill=(38,38,44))
    for c in range(4):
        cx, cy = x0 + c*px, 2238
        d.rounded_rectangle([cx-s/2, cy-s/2, cx+s/2, cy+s/2], radius=s*0.24, fill=(26,26,30))
        d.ellipse([cx-50, cy-50, cx+50, cy+50], fill=glyph_cols[c])
        expected.append([cx, cy, s])
    save(img, "ios_dark", expected)


# 7) 実画面風: 黒壁紙・大きい記号・フォルダ・検索ボタン・ドック
def ios_real():
    W, H = 1125, 2436
    img = Image.new("RGB", (W, H), (0, 0, 0))
    d = ImageDraw.Draw(img)
    cols = [(255,255,255),(255,140,0),(60,220,120),(120,200,255),(255,90,120),
            (255,210,60),(180,140,255),(80,230,230),(255,70,70),(90,160,255)]
    s, px, py = 186, 281, 292
    x0, y0 = 146, 330
    expected, idx = [], 0
    for r in range(6):
        for c in range(4):
            cx, cy = x0 + c*px, y0 + r*py
            if r == 4 and c >= 1:
                d.rounded_rectangle([cx-s/2, cy-s/2, cx+s/2, cy+s/2], radius=44, fill=(34,34,40))
                for fy in range(3):
                    for fx in range(3):
                        mx, my = cx - 52 + fx*52, cy - 52 + fy*52
                        d.rounded_rectangle([mx-21, my-21, mx+21, my+21], radius=10,
                                            fill=cols[(idx + fx + fy*3) % len(cols)])
            else:
                bg = [(26,26,30),(26,26,30),(46,204,113),(26,26,30),
                      (30,110,220),(250,200,40),(26,26,30),(26,26,30)][idx % 8]
                d.rounded_rectangle([cx-s/2, cy-s/2, cx+s/2, cy+s/2], radius=44, fill=bg)
                col = cols[idx % len(cols)]
                if sum(bg) > 430: col = (35,35,45)
                rr = s * 0.40
                if idx % 4 == 0:
                    d.ellipse([cx-rr, cy-rr, cx+rr, cy+rr], fill=col)
                elif idx % 4 == 1:
                    d.rounded_rectangle([cx-rr, cy-rr*0.72, cx+rr, cy+rr*0.72], radius=18, fill=col)
                elif idx % 4 == 2:
                    d.text((cx, cy), chr(65 + idx % 26), font=font(int(s*0.72)), fill=col, anchor="mm")
                else:
                    d.polygon([(cx, cy-rr), (cx+rr, cy+rr*0.8), (cx-rr, cy+rr*0.8)], fill=col)
            if idx == 14:
                d.ellipse([cx+s/2-34, cy-s/2-6, cx+s/2+26, cy-s/2+54], fill=(255,40,55))
                d.text((cx+s/2-4, cy-s/2+24), "1", font=font(38), fill=(255,255,255), anchor="mm")
            d.text((cx, cy + s/2 + 14), f"App{idx+1}", font=font(34), fill=(255,255,255), anchor="ma")
            expected.append([cx, cy, s]); idx += 1
    d.rounded_rectangle([430, 2035, 695, 2115], radius=40, fill=(38,38,44))
    d.text((562, 2075), "検索", font=font(36), fill=(220,220,230), anchor="mm")
    d.rounded_rectangle([26, 2150, W-26, 2396], radius=58, fill=(36,36,42))
    for c in range(4):
        cx, cy = x0 + c*px, 2273
        d.rounded_rectangle([cx-s/2, cy-s/2, cx+s/2, cy+s/2], radius=44, fill=(26,26,30))
        d.ellipse([cx-62, cy-62, cx+62, cy+62], fill=cols[c*2])
        expected.append([cx, cy, s])
    save(img, "ios_real", expected)

iphone_dark(); iphone_light_widget(); android5(); no_icons(); few_icons(); ios_dark(); ios_real()
