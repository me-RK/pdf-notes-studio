
# Generate the original sample PDF and link-preview image.
# Requires Pillow, numpy and Playwright. No user documents or logos are used.
import io, math, random, subprocess, json, os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance
import numpy as np

ROOT = Path(__file__).resolve().parent
F = Path("/usr/share/fonts/truetype/sand-box/google")
KALAM = str(F / "Kalam/Kalam-Regular.ttf")
KALAMB = str(F / "Kalam/Kalam-Bold.ttf")
PATRICK = str(F / "Patrick Hand/PatrickHand-Regular.ttf")
INTER = str(next((F / "Inter").glob("Inter-VariableFont*")))
random.seed(7)

def font(path, size, bold=False):
    f = ImageFont.truetype(path, size)
    if path == INTER:
        try:
            f.set_variation_by_name("Bold" if bold else "Regular")
        except Exception:
            pass
    return f

def inter(size, weight=400):
    f = ImageFont.truetype(INTER, size)
    try:
        axes = f.get_variation_axes()
        vals = []
        for a in axes:
            name = a.get("name", b"")
            if isinstance(name, bytes): name = name.decode()
            vals.append(weight if "Weight" in str(name) or "wght" in str(name) else a.get("default", 14))
        f.set_variation_by_axes(vals)
    except Exception:
        pass
    return f

def paper(w, h, color, line=(174, 198, 211), step=66, top=110):
    im = Image.new("RGB", (w, h), color)
    d = ImageDraw.Draw(im)
    for y in range(top, h - 30, step):
        d.line((0, y, w, y), fill=line, width=2)
    d.line((int(w * .11), 0, int(w * .11), h), fill=(218, 157, 151), width=3)
    return im

def write(im, xy, text, size=42, color=(34, 61, 133), face=KALAM, jitter=2):
    x, y = xy
    d = ImageDraw.Draw(im)
    f = font(face, size)
    # Write word by word with slight baseline variation.
    for word in text.split(" "):
        d.text((x, y + random.randint(-jitter, jitter)), word, font=f, fill=color)
        x += d.textlength(word + " ", font=f)

def label(im, text, y=34):
    d = ImageDraw.Draw(im)
    f = inter(23, 650)
    w = d.textlength(text, font=f)
    x = im.width - w - 54
    d.rounded_rectangle((x - 16, y - 8, x + w + 16, y + 36), radius=12, fill=(255, 250, 235), outline=(160, 113, 55), width=2)
    d.text((x, y), text, font=f, fill=(128, 78, 25))

def scan(im, shade=.16, noise=5, blur=0, warm=0):
    a = np.asarray(im).astype(np.float32)
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    s = 1 - shade * (0.55 * (1 - xx / w) + 0.45 * (yy / h) ** 1.6)
    s -= shade * .35 * np.exp(-((xx - w * .5) / (w * .06)) ** 2) * .2
    rng = np.random.default_rng(11 + w)
    n = rng.normal(0, noise, (h, w))
    a = a * s[..., None] + n[..., None]
    if warm:
        a[..., 2] -= warm
    # Dark scanner edges
    edge = np.minimum.reduce([xx, w - 1 - xx, yy, h - 1 - yy])
    a[edge < 8] *= .78
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if blur:
        out = out.filter(ImageFilter.GaussianBlur(blur))
    return out

def leaf(d, cx, cy, scale=1, color=(28, 112, 89), width=5):
    pts = []
    for t in np.linspace(0, 1, 30):
        pts.append((cx - 70*scale + 140*scale*t, cy + 65*scale - 130*scale*t - math.sin(math.pi*t)*55*scale))
    for t in np.linspace(1, 0, 30):
        pts.append((cx - 70*scale + 140*scale*t, cy + 65*scale - 130*scale*t + math.sin(math.pi*t)*55*scale))
    d.line(pts + [pts[0]], fill=color, width=width, joint="curve")
    d.line((cx-88*scale, cy+82*scale, cx+58*scale, cy-54*scale), fill=color, width=max(2, width-2))
    for k in [-.4, 0, .4]:
        x = cx + 70*scale*k
        y = cy - 65*scale*k
        d.line((x, y, x-8*scale, y-43*scale), fill=color, width=max(2, width-2))
        d.line((x, y, x+43*scale, y+5*scale), fill=color, width=max(2, width-2))

def page1(clean=False):
    w, h = 1000, 1414
    im = paper(w, h, (255,255,255) if clean else (244,235,207))
    write(im, (145, 122), "Photosynthesis", 76, (26, 48, 112), KALAMB)
    d = ImageDraw.Draw(im)
    d.line((148, 226, 655, 222), fill=(34, 61, 133), width=4)
    lines = [
        "Plants make their own food",
        "using sunlight, water and",
        "carbon dioxide.",
        "",
        "Chlorophyll in the leaves",
        "captures energy from sunlight.",
        "",
        "The plant makes glucose",
        "and releases oxygen.",
    ]
    y = 280
    for line in lines:
        write(im, (145, y), line, 45)
        y += 66
    d = ImageDraw.Draw(im)
    leaf(d, 530, 1020, 1.45)
    d.ellipse((205, 900, 285, 980), outline=(196, 139, 35), width=5)
    for ang in range(0, 360, 45):
        r = math.radians(ang)
        d.line((245+54*math.cos(r), 940+54*math.sin(r), 245+72*math.cos(r), 940+72*math.sin(r)), fill=(196,139,35), width=4)
    write(im, (700, 1000), "leaf", 36, (28,112,89))
    write(im, (145, 1200), "Remember:", 43, (150, 55, 48), KALAMB)
    write(im, (145, 1266), "Green plants make oxygen.", 43)
    label(im, "SAMPLE NOTES")
    return im

def page2():
    w, h = 707, 1000
    im = paper(w, h, (232,232,226), line=(187,196,197), step=55, top=85)
    write(im, (105, 105), "The water cycle", 55, (80,80,80), PATRICK)
    lines = [
        "1. Evaporation",
        "   Sun heats water in",
        "   oceans and lakes.",
        "",
        "2. Condensation",
        "   Water vapour cools",
        "   and forms clouds.",
        "",
        "3. Precipitation",
        "   Water falls as rain.",
        "",
        "4. Collection",
        "   Rivers carry it back.",
    ]
    y=208
    for line in lines:
        write(im,(105,y),line,31,(105,105,102),PATRICK,1)
        y += 55
    label(im,"SAMPLE NOTES",24)
    return im

def page3():
    w,h=1240,877
    im=paper(w,h,(239,230,210),line=(190,190,174),step=61,top=90)
    write(im,(165,105),"Revision checklist",66,(91,66,128),KALAMB)
    d=ImageDraw.Draw(im)
    items=[
        "Explain how plants make food",
        "Draw and label a leaf",
        "Name the stages of the water cycle",
        "Write two examples of condensation",
        "Teach the lesson to a classmate",
    ]
    for i,t in enumerate(items):
        y=245+i*105
        d.rounded_rectangle((170,y+10,204,y+44),radius=4,outline=(91,66,128),width=3)
        if i<2:
            d.line((175,y+26,186,y+40,211,y+3),fill=(25,111,96),width=5)
        write(im,(232,y),t,43,(65,62,105))
    label(im,"SAMPLE NOTES",24)
    return im

def make_pdf():
    p1=scan(page1(),shade=.22,noise=2.5,warm=5)
    p2=scan(page2(),shade=.32,noise=4,blur=.65)
    p3=scan(page3(),shade=.12,noise=2)
    pages=[(p1,595.28,841.89),(p2,419.53,595.28),(p3,841.89,595.28)]
    out=ROOT/"public"/"samples"
    out.mkdir(parents=True,exist_ok=True)
    tmp=Path("/tmp/pns-launch")
    tmp.mkdir(exist_ok=True)
    meta=[]
    for i,(im,w,h) in enumerate(pages):
        f=tmp/f"sample-{i+1}.jpg"
        im=im.resize((int(im.width*.8),int(im.height*.8)),Image.Resampling.LANCZOS)
        im.save(f,"JPEG",quality=62,optimize=True)
        meta.append({"path":str(f),"width":w,"height":h})
    (tmp/"pages.json").write_text(json.dumps(meta))
    js = r"""
const fs=require('fs');
const {PDFDocument}=require(process.cwd()+'/node_modules/pdf-lib');
(async()=>{
 const doc=await PDFDocument.create();
 doc.setTitle('Sample handwritten notes');
 doc.setSubject('Original sample document for trying PDF Notes Studio');
 doc.setCreator('PDF Notes Studio');
 doc.setProducer('PDF Notes Studio');
 for(const p of JSON.parse(fs.readFileSync('/tmp/pns-launch/pages.json','utf8'))){
   const img=await doc.embedJpg(fs.readFileSync(p.path));
   doc.addPage([p.width,p.height]).drawImage(img,{x:0,y:0,width:p.width,height:p.height});
 }
 fs.writeFileSync(process.cwd()+'/public/samples/sample-notes.pdf',await doc.save());
})().catch(e=>{console.error(e);process.exit(1)});
"""
    subprocess.run(["node","-e",js],cwd=ROOT,check=True)
    print("sample", (out/"sample-notes.pdf").stat().st_size)

def rotate_card(base, card, center, angle, shadow=True):
    card=card.convert("RGBA")
    rot=card.rotate(angle,resample=Image.Resampling.BICUBIC,expand=True)
    x=int(center[0]-rot.width/2); y=int(center[1]-rot.height/2)
    if shadow:
        alpha=rot.getchannel("A")
        sh=Image.new("RGBA",base.size,(0,0,0,0))
        mask=Image.new("L",base.size,0)
        mask.paste(alpha,(x+5,y+15))
        mask=mask.filter(ImageFilter.GaussianBlur(15))
        sh.putalpha(mask.point(lambda v:int(v*.32)))
        base.alpha_composite(sh)
    base.alpha_composite(rot,(x,y))

def pill(base,text,center,bg,fg):
    d=ImageDraw.Draw(base)
    f=inter(25,700)
    w=d.textlength(text,font=f)
    x,y=center
    d.rounded_rectangle((x-w/2-23,y-23,x+w/2+23,y+23),radius=23,fill=bg)
    d.text((x,y),text,font=f,fill=fg,anchor="mm")

def make_og():
    # Render at 2x for smooth edges.
    S=2
    W,H=1200*S,630*S
    bg=Image.new("RGBA",(W,H),(237,234,226,255))
    d=ImageDraw.Draw(bg)
    d.rounded_rectangle((650*S, -100*S, 1340*S, 750*S),radius=100*S,fill=(15,118,110,255))

    # Brand mark
    d.rounded_rectangle((64*S,58*S,120*S,114*S),radius=13*S,fill=(15,118,110))
    def pt(x,y): return ((64+x)*S,(58+y)*S)
    d.line([pt(18,12),pt(32,12),pt(40,20),pt(40,44),pt(18,44),pt(18,12)],fill="white",width=3*S,joint="curve")
    d.line([pt(22,31),pt(27,36),pt(35,26)],fill="white",width=3*S,joint="curve")
    d.text((136*S,86*S),"PDF Notes Studio",font=inter(42,750),fill=(27,34,42),anchor="lm")

    d.text((64*S,184*S),"FOR TEACHERS, LECTURERS & STUDENTS",font=inter(19,700),fill=(15,118,110))
    title=inter(70,750)
    for i,line in enumerate(["Brand your study","PDFs before you","share them."]):
        d.text((60*S,(222+i*79)*S),line,font=title,fill=(27,34,42))
    d.text((64*S,480*S),"Clean up notes, add your name",font=inter(26,450),fill=(75,84,92))
    d.text((64*S,515*S),"and create a matching cover.",font=inter(26,450),fill=(75,84,92))

    # before
    random.seed(7)
    before=scan(page1(),shade=.40,noise=8,blur=1.0,warm=10)
    before=ImageEnhance.Contrast(before).enhance(.88)
    # after
    random.seed(7)
    clean=page1(True).convert("RGBA")
    wm=Image.new("RGBA",clean.size,(0,0,0,0))
    wd=ImageDraw.Draw(wm)
    wd.text((500,710),"Your Name",font=inter(125,750),fill=(15,118,110,65),anchor="mm")
    wm=wm.rotate(32,resample=Image.Resampling.BICUBIC,center=(500,710))
    clean=Image.alpha_composite(clean,wm)
    cd=ImageDraw.Draw(clean)
    cd.rectangle((0,0,1000,26),fill=(15,118,110))
    cd.rectangle((40,1350,960,1414),fill="white")
    cd.line((48,1352,952,1352),fill=(190,205,201),width=2)
    cd.text((52,1363),"Your Name  |  @yournotes",font=inter(31,600),fill=(15,118,110))
    cd.text((948,1363),"1 / 3",font=inter(31,500),fill=(75,84,92),anchor="ra")

    b=before.resize((300*S,424*S),Image.Resampling.LANCZOS)
    a=clean.resize((350*S,495*S),Image.Resampling.LANCZOS)
    rotate_card(bg,b,(735*S,294*S),10)
    rotate_card(bg,a,(990*S,294*S),-5)
    pill(bg,"Before",(730*S,578*S),(255,255,255),(91,101,112))
    pill(bg,"After",(990*S,578*S),(255,255,255),(15,118,110))

    # arrow between labels
    d=ImageDraw.Draw(bg)
    d.line((812*S,578*S,900*S,578*S),fill=(255,255,255),width=4*S)
    d.line((886*S,565*S,902*S,578*S,886*S,591*S),fill=(255,255,255),width=4*S,joint="curve")

    final=bg.convert("RGB").resize((1200,630),Image.Resampling.LANCZOS)
    dest=ROOT/"public"/"og-preview.jpg"
    final.save(dest,"JPEG",quality=88,optimize=True,progressive=True)
    print("og",dest.stat().st_size)

if __name__=="__main__":
    make_pdf()
    make_og()
