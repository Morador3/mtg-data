import json,base64,io,os,sys
from PIL import Image
def chunk(i):
    ck=i[0]+str(int(i[1],16)//4)
    for p in (f'tifix/gp/{ck}.json',f'tifix/{ck}.json',f'tb/gp/{ck}.json'):
        if os.path.exists(p): return json.load(open(p))
_c={}
def img(i,big=False):
    ck=i[0]+str(int(i[1],16)//4)
    if ck not in _c: _c[ck]=chunk(i)
    return Image.open(io.BytesIO(base64.b64decode(_c[ck][i]))).convert('RGB').resize((420,600) if big else (210,300))
def render(g,out):
    w=g['w'];n=len(g['i']);h=(n+w-1)//w
    C=Image.new('RGB',(210*w,300*h))
    for j,i in enumerate(g['i']): C.paste(img(i),((j%w)*210,(j//w)*300))
    C.save(out,quality=80)
if __name__=='__main__':
    d=json.load(open('tifix/pano.json'))
    for a in sys.argv[1:]:
        gr,s,ix=a.split(':'); render(d[gr][s][int(ix)],f'/tmp/r_{s}_{ix}.jpg')
