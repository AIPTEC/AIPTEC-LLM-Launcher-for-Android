# -*- coding: utf-8 -*-
"""Генерация иконок AIPTEC LLM Launcher.

Дизайн по ТЗ владельца: тёмно-синий фон, пирамида (контур, без заливки,
синяя, слабое свечение) и поверх — AIPTEC полупрозрачным шрифтом.

Запуск: python tools/make_icons.py
Результат: www/favicon.ico, www/favicon-32.png, www/apple-touch-icon.png,
www/img/icon-192.png, www/img/icon-512.png, assets/icon-source.png (1024,
источник для @capacitor/assets при сборке APK).
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

BG = (10, 22, 48)          # тёмно-синий фон (#0A1630)
BG2 = (16, 32, 66)         # лёгкий градиент к центру
LINE = (90, 140, 255)      # синий контур пирамиды
GLOW = (70, 120, 255)      # свечение
TEXT = (220, 230, 255)     # полупрозрачный текст


def font(size, bold=True):
    cands = []
    if bold:
        cands += [r"C:\Windows\Fonts\arialbd.ttf",
                  r"C:\Windows\Fonts\segoeuib.ttf",
                  r"C:\Windows\Fonts\calibrib.ttf"]
    cands += [r"C:\Windows\Fonts\arial.ttf",
              r"C:\Windows\Fonts\segoeui.ttf"]
    for p in cands:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def draw_icon(size):
    """Рисует иконку size×size и возвращает RGBA."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # фон со скруглением и мягким градиентом
    r = max(2, int(size * 0.18))
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=BG)
    grad = Image.new("L", (size, size), 0)
    gd = ImageDraw.Draw(grad)
    gd.ellipse([-size * 0.3, -size * 0.35, size * 1.3, size * 1.15], fill=46)
    grad = grad.filter(ImageFilter.GaussianBlur(size * 0.18))
    layer = Image.new("RGBA", (size, size), BG2)
    img.paste(Image.composite(layer, img, grad), (0, 0), grad)
    d = ImageDraw.Draw(img)

    # пирамида: контурный треугольник
    cx = size / 2
    apex = (cx, size * 0.16)
    left = (size * 0.14, size * 0.82)
    right = (size * 0.86, size * 0.82)
    w = max(2, int(size * 0.028))

    # слабое свечение: размываем копию контура
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd2 = ImageDraw.Draw(glow)
    gd2.line([apex, left, right, apex], fill=GLOW + (210,), width=w * 2)
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.03))
    img = Image.alpha_composite(img, glow)
    d = ImageDraw.Draw(img)

    # чёткий контур поверх
    d.line([apex, left, right, apex], fill=LINE + (255,), width=w, joint="curve")

    # AIPTEC поверх, слегка прозрачный
    fs = max(8, int(size * 0.155))
    f = font(fs)
    txt = "AIPTEC"
    bbox = d.textbbox((0, 0), txt, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    pos = (cx - tw / 2 - bbox[0], size * 0.52 - th / 2 - bbox[1])
    # тень для читаемости
    sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.text((pos[0], pos[1] + size * 0.008), txt, font=f,
            fill=(0, 0, 0, 160))
    sh = sh.filter(ImageFilter.GaussianBlur(size * 0.006))
    img = Image.alpha_composite(img, sh)
    d = ImageDraw.Draw(img)
    d.text(pos, txt, font=f, fill=TEXT + (168,))  # слегка прозрачный

    return img


def draw_foreground(size):
    """Адаптивная иконка Android: только пирамида + текст на прозрачном
    фоне, весь контент внутри safe-zone (центральные ~66% квадрата)."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = size * 0.66          # safe-zone
    off = (size - s) / 2

    def pt(x, y):            # координаты внутри safe-zone
        return (off + x * s, off + y * s)

    apex = pt(0.5, 0.16)
    left = pt(0.14, 0.82)
    right = pt(0.86, 0.82)
    w = max(2, int(s * 0.028))

    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd2 = ImageDraw.Draw(glow)
    gd2.line([apex, left, right, apex], fill=GLOW + (210,), width=w * 2)
    glow = glow.filter(ImageFilter.GaussianBlur(s * 0.03))
    img = Image.alpha_composite(img, glow)
    d = ImageDraw.Draw(img)
    d.line([apex, left, right, apex], fill=LINE + (255,), width=w, joint="curve")

    fs = max(8, int(s * 0.155))
    f = font(fs)
    txt = "AIPTEC"
    bbox = d.textbbox((0, 0), txt, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    pos = (size / 2 - tw / 2 - bbox[0], size * 0.52 - th / 2 - bbox[1])
    sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.text((pos[0], pos[1] + size * 0.008), txt, font=f, fill=(0, 0, 0, 160))
    sh = sh.filter(ImageFilter.GaussianBlur(size * 0.006))
    img = Image.alpha_composite(img, sh)
    d = ImageDraw.Draw(img)
    d.text(pos, txt, font=f, fill=TEXT + (168,))
    return img


def save(path, img):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print("->", os.path.relpath(path, ROOT))


def main():
    www = os.path.join(ROOT, "www")

    # 1024 — источник для Android-иконки (@capacitor/assets)
    save(os.path.join(ROOT, "assets", "icon-source.png"), draw_icon(1024))
    save(os.path.join(ROOT, "assets", "icon-foreground.png"),
         draw_foreground(1024))
    save(os.path.join(www, "img", "icon-512.png"), draw_icon(512))
    save(os.path.join(www, "img", "icon-192.png"), draw_icon(192))
    save(os.path.join(www, "apple-touch-icon.png"), draw_icon(180))
    save(os.path.join(www, "favicon-32.png"), draw_icon(32))

    # favicon.ico: 16 + 32 + 48
    ico = os.path.join(www, "favicon.ico")
    os.makedirs(os.path.dirname(ico), exist_ok=True)
    imgs = [draw_icon(s) for s in (16, 32, 48)]
    imgs[-1].save(ico, format="ICO", sizes=[(16, 16), (32, 32), (48, 48)],
                 append_images=imgs[:-1])
    print("->", os.path.relpath(ico, ROOT))
    print("Готово.")


if __name__ == "__main__":
    main()