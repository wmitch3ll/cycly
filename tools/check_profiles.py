# Checks every tag test in Cycly's BRouter profiles against the lookup tables of several BRouter
# releases, so a profile never uses a tag the public server doesn't know.
# Usage: get each release's misc/profiles2/lookups.dat into /tmp/lookups-<version>.dat, then
#   python3 tools/check_profiles.py profiles/cycly-*.brf
import re, sys
def load(path):
    lk={'way':{},'node':{}}; ctx=None
    for line in open(path, encoding='latin-1'):
        line=line.strip(); m=re.match(r'---context:(\w+)',line)
        if m: ctx=m.group(1); continue
        if ctx and ';' in line:
            k,rest=line.split(';',1); p=rest.split()
            if len(p)>=2: lk[ctx].setdefault(k,set()).add(p[1])
    return lk
vers=['1.6.3','1.7.0','1.7.5','1.7.8','1.7.10']
L=[load(f'/tmp/lookups-{v}.dat') for v in vers]
PSEUDO={'reversedirection','nodeaccessgranted'}
bad=0
for f in sys.argv[1:]:
    ctx=None
    for n,line in enumerate(open(f),1):
        code=line.split('#',1)[0]; m=re.match(r'---context:(\w+)',code.strip())
        if m: ctx=m.group(1); continue
        if ctx not in ('way','node'): continue
        for tok in code.split():
            if '=' in tok and not tok.startswith('='):
                k,vals=tok.split('=',1)
                if k in PSEUDO: continue
                miss=[v for v,l in zip(vers,L) if k not in l[ctx]]
                if miss: print(f'{f}:{n}: key {k} missing in {miss}'); bad+=1; continue
                for val in [x for x in vals.split('|') if x]:
                    miss=[v for v,l in zip(vers,L) if val not in l[ctx][k]]
                    if miss: print(f'{f}:{n}: {k}={val} missing in {miss}'); bad+=1
print('problems:', bad)
