# Ordena las cartas de cada panorama por continuidad de la ilustración en las juntas
import json,itertools,sys
import numpy as np
sys.path.insert(0,'scripts'); from ti_render import img
INS=[6,8,10,12,14,16,18,20,22]   # px sobre 210 de ancho: borde negro + marco
def arr(i): return np.asarray(img(i,True),dtype=np.float32)
Y0,Y1=72,312   # franja de la ilustración (sobre 600 de alto)
from scipy.ndimage import uniform_filter1d
FR=json.load(open('/tmp/frames.json'))
WIN={'1993':((30,52),(366,390)),'1997':((30,56),(362,390)),'2003':((25,45),(372,395)),'2015':((22,42),(370,398)),'full':((8,30),(390,412))}
def edges(A,i=None):
    f=FR.get((i or '').split('_')[0],('2015','black',False,''))
    if f[1]=='borderless': return 6,413
    (l0,l1),(r0,r1)=WIN['full' if f[2] else f[0]]
    D=np.diff(A[80:300],axis=1); line=np.abs(D.mean(0)).sum(1)
    Ls=[x for x in range(l0,l1) if line[x]>12]; Rs=[x for x in range(r0,r1) if line[x]>12]
    return (Ls[-1] if Ls else l1)+3, (Rs[0] if Rs else r0)-2
def prof(A,x0,x1):
    p=A[:,x0:x1].mean(1); return uniform_filter1d(p,5,axis=0)
def cost(A,B,ia=None,ib=None):
    la,ra=edges(A,ia); lb,rb=edges(B,ib)
    pa=prof(A,ra-6,ra); pb=prof(B,lb,lb+6)
    best=1e9
    for sh in range(-6,7):
        a=pa[Y0+sh:Y1+sh]; b=pb[Y0:Y1]
        d=np.abs(a-b).mean(1); v=float(np.mean(np.sort(d)[:int(len(d)*.85)]))
        best=min(best,v+abs(sh)*0.3)
    return best
def best_path(ids):
    n=len(ids); M=[arr(i) for i in ids]
    C=np.array([[cost(M[a],M[b],ids[a],ids[b]) if a!=b else 1e9 for b in range(n)] for a in range(n)])
    # Held-Karp: camino hamiltoniano de coste mínimo
    INF=1e18; dp={}
    for i in range(n): dp[(1<<i,i)]=(0,-1)
    for m in range(1,1<<n):
        for j in range(n):
            if (m,j) not in dp: continue
            c,_=dp[(m,j)]
            for k in range(n):
                if m>>k&1: continue
                nm=m|1<<k; v=c+C[j,k]
                if v<dp.get((nm,k),(INF,))[0]: dp[(nm,k)]=(v,j)
    full=(1<<n)-1; end=min(range(n),key=lambda j:dp[(full,j)][0]); tot=dp[(full,end)][0]
    path=[];m=full;j=end
    while j!=-1: path.append(j); pj=dp[(m,j)][1]; m^=1<<j; j=pj
    return path[::-1],tot/(n-1),C
if __name__=='__main__':
    d=json.load(open('tifix/pano.json')); rep=[]
    for gr,v in d.items():
        for s,gs in v.items():
            for x in gs:
                n=len(x['i'])
                if 'anverso' in x['t'] or x['w']<n and 'pxtc' not in s and 'mkm' not in s: continue
                p,avg,C=best_path(x['i'])
                old=sum(C[a,a+1] for a in range(n-1))/(n-1)
                if avg>0.75*old: p=list(range(n))   # el número de coleccionista suele ir de izquierda a derecha: sólo se cambia si las juntas lo contradicen claramente
                ch=p!=list(range(n)) and p!=list(range(n))[::-1]
                x['i']=[x['i'][j] for j in p]; x['k']=[x['k'][j] for j in p]
                if s in('mkm','pxtc'): x['w']=n
                rep.append((s,x['t'][:20],n,round(old,1),round(avg,1),ch,p))
    json.dump(d,open('tifix/pano.json','w'),ensure_ascii=False,separators=(',',':'))
    for r in rep: print(*r)
