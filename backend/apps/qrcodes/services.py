from io import BytesIO

import segno


def svg_qr(url):
    image = BytesIO()
    segno.make_qr(url, error="m").save(image, kind="svg", scale=8, border=4, dark="#000", light="#fff")
    return image.getvalue()
