"""Rebuild the regional Miocene reconstruction. Requires numpy, scipy,
Pillow, pyshp, OpenCV, pdftoppm and curl. See docs/columbia.md for interpretation.
Run from repository root: python3 scripts/columbia.py
"""
from concurrent.futures import ThreadPoolExecutor
import io, json, zipfile
import shapefile
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter as blur, map_coordinates, binary_fill_holes, distance_transform_edt
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

out = Path('public/assets/dem')
cache = TemporaryDirectory()
tmp = Path(cache.name)

def fetch(url, name):
    run(['curl', '-fsSL', '--retry', '3', url, '-o', tmp/name], check=True)
    return tmp/name

def tile(xy):
    x,y = xy
    url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/7/{x}/{y}.png'
    rgb = np.asarray(Image.open(fetch(url, f'{x}-{y}.png')).convert('RGB'), float)
    return rgb[:,:,0]*256+rgb[:,:,1]-32768

with ThreadPoolExecutor(6) as pool:
    tiles = list(pool.map(tile, [(x,y) for y in range(42,49) for x in range(17,24)]))
dem = np.block([tiles[i:i+7] for i in range(0,49,7)])
pdf = fetch('https://pubs.usgs.gov/sir/2017/5022/n/sir20175022n.pdf', 'map.pdf')
run(['pdftoppm','-f','16','-l','16','-scale-to','2500','-singlefile','-png',pdf,tmp/'map'],check=True)
# Fig. 1: 49° and 42° parallels, 120° meridian. Work in half-resolution plate pixels.
fig = np.array(Image.open(tmp/'map.png').convert('RGB'))
mask = np.max(np.abs(fig.astype(float)-[151,140,86]),axis=2)<12
mask[:374]=False
mask[1750:]=False
mask = cv2.morphologyEx(mask.astype('uint8'),cv2.MORPH_CLOSE,np.ones((8,8),'uint8'))
mask = binary_fill_holes(mask)
z,x = np.mgrid[:1024,:1024]
X,Z = x-512+398,z-512+407
lat = 49-(Z-185)*7/600
lon = -120+(X-420)/69.5
tx = (lon+180)/360*128
ty = (1-np.arcsinh(np.tan(np.radians(lat)))/np.pi)*64
relief = map_coordinates(dem,[(ty-42)*256-.5,(tx-17)*256-.5], order=1,mode='nearest')
# Resolve Hood Canal, Admiralty Inlet and the southern arms more finely
# before sampling them on the regional mesh. Keep only sea-connected depths.
def sound_tile(xy):
    x,y=xy
    url=f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/{x}/{y}.png'
    rgb=np.asarray(Image.open(fetch(url,f'sound-{x}-{y}.png')).convert('RGB'),float)
    return rgb[:,:,0]*256+rgb[:,:,1]-32768

with ThreadPoolExecutor(6) as pool:
    local=list(pool.map(sound_tile,[(i,j) for j in range(174,181) for i in range(78,83)]))
sound=np.block([local[i:i+5] for i in range(0,len(local),5)])
_,sea=cv2.connectedComponents((sound<0).astype('uint8'))
strait=sea[round((176.91-174)*256),round(((-124.7+180)/360*512-78)*256)]
assert strait!=0
ocean=sea==strait
depth=np.where(ocean,-sound,0)
# Broaden the finest connected channels just enough to survive the radial
# mesh's coarser triangles. The depth scale is illustrative.
depth=cv2.dilate(depth,np.ones((7,7),'uint8'))
local_depth=map_coordinates(blur(depth,1.8),[(ty*4-174)*256-.5,(tx*4-78)*256-.5],order=1)
inlet=np.maximum(local_depth,np.maximum(0,-relief))
salish=(lat>46.84)&(lon<-121.9)&(lon>-125.1)
inlet=np.where(salish,np.clip(inlet/200,0,1)**.44,0)
inlet*=np.clip((51.4-lat)/1.7,0,1)*np.clip((lon+125.1)/.35,0,1)
assert inlet[410:430,358:369].max()>.45
province = map_coordinates(mask.astype(float),[Z*2,X*2],order=0)>.5
# Preserve just the northern connected flood province. The Steens centre
# and Oregon-Idaho graben are not sources for these Washington floods.
province &= (Z<632) & ((Z<514)|(Z<550+(610-X)*.33)) & ((X<640)|(Z<507))
province &= (Z<586) | (X<501)
province |= ((Z-477)**2+((X-281)*.35)**2<8**2)
_,labels=cv2.connectedComponents(province.astype('uint8'))
province = labels==labels[512,512]
assert 70000<province.sum()<165000
# Lower and smooth the pre-Quaternary Cascade arc. Remove modern cones,
# narrow incised gorges and scablands inside the depositional corridor.
rng=np.random.default_rng(372)
texture=blur(rng.normal(size=X.shape),2)*64+blur(rng.normal(size=X.shape),7)*440
upland=blur(np.clip(relief,-400,2300),.55)*.55+texture
basin=blur(province.astype(float),5)
floor=32+np.maximum(X-142,0)*.32+texture*.36
base=np.maximum(6, upland*(1-basin)+floor*basin)
# Fill the future glacial troughs with a low sedimentary surface. Keep
# the fixed Pacific shore separate from these animated inland basins.
lowland=blur((inlet>.02).astype(float),4)
base=np.maximum(base,lowland*(78+texture*.24))
# Extend the DEM beyond the flood plate so Cape Scott and the passages
# along northern Vancouver Island aren't clipped by its western edge.
coast=np.interp(Z,[100,235,330,420,470,540,650,800],[55,85,124,146,148,130,110,96])
base=np.where(X<coast+texture*.1,np.maximum(-300,(X-coast)*6),base)
base=np.pad(base,128,mode='edge')
row,col=np.mgrid[:640,:1280]
north=49-(row-418)*7/600
east=-120+(col-662)/69.5
survey=map_coordinates(dem,[
    ((1-np.arcsinh(np.tan(np.radians(north)))/np.pi)*64-42)*256-.5,
    ((east+180)/360*128-17)*256-.5],order=1,mode='nearest')
# Canadian fiords often read as zero rather than negative depth. Resolve
# their shorelines independently of DEM coverage, then reduce to the mesh.
coastfile=fetch('https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_land.zip','land.zip')
outline=np.zeros((640*4,1280*4),'uint8')
for shape in shapefile.Reader(str(coastfile)).iterShapes():
    rings=[]
    for ring in np.split(np.asarray(shape.points),shape.parts[1:]):
        if not len(ring): continue
        a,b=ring.min(axis=0)
        c,d=ring.max(axis=0)
        if c<-130 or a>-111 or b>54 or d<46: continue
        rings.append(np.rint(((ring+[120,-49])*[69.5,-600/7]+[662,418])*4).astype('int32'))
    if rings: cv2.fillPoly(outline,rings,255)
land_fraction=cv2.resize(outline,(1280,640),interpolation=cv2.INTER_AREA)
survey=np.where(land_fraction<175,np.minimum(survey,-85),np.maximum(survey,12))
# Preserve a continuous navigation channel through the Seymour Narrows
# even where the depth tiles or terrain triangulation close the gap.
route=np.asarray([(-127.78,50.91),(-127.15,50.64),(-126.76,50.58),
    (-126.34,50.48),(-126.05,50.47),(-125.78,50.39),(-125.52,50.34),
    (-125.42,50.25),(-125.38,50.14),(-125.35,50.09),(-125.23,49.99),
    (-125.13,49.86),(-124.79,49.71)])
channel=np.zeros(survey.shape,'uint8')
cv2.polylines(channel,[np.rint((route+[120,-49])*[69.5,-600/7]+[662,418]).astype('int32')],False,1,5)
# At the western bend a radial mesh diagonal spans both banks.
cv2.circle(channel,(218,289),6,1,-1)
survey=np.where(channel>0,np.minimum(survey,-245),survey)
# Keep the marine passages open throughout. Only the inland Puget
# troughs start filled; they are excavated during the animation.
_,water=cv2.connectedComponents((survey<0).astype('uint8'))
marine=water==water[400,20]
assert water[400,20]!=0
shore=np.where(marine,np.clip(survey,-300,-16),np.maximum(22,blur(np.maximum(0,survey),.5)*.55))
blend=np.clip((north-47.1)*2,0,1)*np.clip((-east-123.25)*2,0,1)
blend=np.maximum(blend,np.clip((north-48.17)*5,0,1))
base[:640]+=blend*(shore-base[:640])
base=np.round(base).astype(int)
_,land=cv2.connectedComponents((base>0).astype('uint8'))
assert land[350,285]!=0 and land[350,285]!=land[320,420], 'Vancouver Island must be offshore'
(base+1024).astype('<u2').tofile(out/'columbia.bin')
(out/'columbia.json').write_text(json.dumps(dict(width=1280,height=1280,span=70000,
    offset=1024,min=int(base.min()),max=int(base.max())),indent=2)+'\n')
base=base[128:-128,128:-128]

# Dalton et al. (2023), NADI-1 optimal margins, CC BY 4.0. Interpolate
# between dated polygons using distances to the two enclosing fronts.
archive=zipfile.ZipFile(fetch('https://zenodo.org/records/8161764/files/NADI-1%20shapefiles%20Dalton%20et%20al.%20QSR.zip','ice.zip'))
def margin(age):
    name=next(n for n in archive.namelist() if f'/{age}ka_cal_OPTIMAL' in n and n.endswith('.shp'))
    raster=np.zeros(north.shape,'uint8')
    for polygon in shapefile.Reader(shp=io.BytesIO(archive.read(name))).iterShapes():
        a,b,c,d=polygon.bbox
        if c<-130 or a>-111 or b>54 or d<46: continue
        pts=np.rint((np.asarray(polygon.points)+[120,-49])*[69.5,-600/7]+[662,418]).astype('int32')
        cv2.fillPoly(raster,np.split(pts,polygon.parts[1:]),1)
    def dist(mask): return cv2.distanceTransform(mask,cv2.DIST_L2,5)
    return dist(raster)-dist(1-raster)

dates=[19,18,17,16.5,16,15.5,15,14.5,14,13,12]
clock=[.32,.395,.475,.515,.835,.86,.88,.90,.92,.94,.955]
fronts=[margin(age) for age in dates]
extent=np.maximum.reduce(fronts)
start=np.where(fronts[0]>0,.32-np.clip(fronts[0]/220,0,1)*.08,1.)
end=np.full_like(start,.955)
for i,(a,b) in enumerate(zip(fronts,fronts[1:])):
    crossing=clock[i]+(clock[i+1]-clock[i])*abs(a)/(abs(a)+abs(b))
    start=np.where((a<0)&(b>0),np.minimum(start,crossing),start)
    end=np.where((a>0)&(b<0),crossing,end)
end=np.where(fronts[-1]>0,.955,end)
# Keep the western outlet ahead of the inland retreat within the same
# 500-year interval. No exact dates are implied by the animation clock.
west=np.clip((-east-123.1)/1.1,0,1)
end=np.where((end>.515)&(end<.835),.74+(end-.515)*.28-.065*west,end)
start=np.where(extent>0,start,.51)
end=np.where(extent>0,end,.74)
# Rounded ice surface above the regional valley floor, thinning toward
# mapped termini. Height is illustrative, not measured palaeo-thickness.
bed=np.maximum(0,survey)*.5
surface=blur(bed,12)+np.minimum(750,54*np.sqrt(np.maximum(0,extent)))
surface=np.where(extent>0,surface*np.clip(extent/4,0,1),0)
ice=np.stack([blur(start,2),blur(end,2),blur(surface,.8)/1800],axis=2)
Image.fromarray(np.rint(np.clip(ice,0,1)*255).astype('uint8')).save(out/'columbia-ice.png')

# Same angular fractures, intact bridges and splays as the live curtain.
atlas=json.loads(run(['node_modules/.bin/vite-node','scripts/columbia-fractures.ts'],
                     check=True,capture_output=True).stdout)
cracks=np.zeros((1024,512,3))
cross=((np.arange(512)+.5)/512-.5)*atlas['ruptureWidth']
for j,lines in enumerate(atlas['rows']):
    for line in lines:
        d=abs(cross-line['x'])/line['width']
        taper=line['taper']
        slot=taper*np.clip((1.12-d)*2,0,1)
        bank=taper*np.exp(-((d-1.38)/.7)**2)
        feed=slot*line['strength']
        cracks[j]=np.maximum(cracks[j],np.stack([slot,bank,feed],axis=1))
Image.fromarray(np.rint(cracks*255).astype('uint8')).save(out/'columbia-cracks.png')

# Least-cost propagation from the feeding segments, excluding dry splays.
def trace(x0,z0,length):
    u=((X-x0-.31*(Z-z0))*56000/1024/atlas['ruptureWidth']+.5)*512-.5
    v=((Z-z0)/length+.5)*1024-.5
    return map_coordinates(cracks[:,:,2],[v,u],order=1)>.24
vents=[trace(594,487,76),trace(561,458,94),trace(532,432,62)]
def arrival(allowed,source):
    ids=np.arange(x.size).reshape(x.shape)
    edges=[]
    cost=1+blur(rng.random(x.shape),3)*.65+.8*abs(texture)/45
    for dx,dz in [(1,0),(0,1),(1,1),(1,-1)]:
        ok=allowed & np.roll(allowed,(-dz,-dx),(0,1))
        edges.append((ids[ok],ids[ok]+dz*1024+dx,cost[ok]*np.hypot(dx,dz)))
    a,b,w=[np.concatenate(c) for c in zip(*edges)]
    graph=coo_matrix((w,(a,b)),shape=(x.size,x.size)).tocsr()
    d=dijkstra(graph,directed=False,indices=ids[source&allowed],min_only=True).reshape(x.shape)
    d[~np.isfinite(d)]=np.nan
    return np.nan_to_num(d/np.nanmax(d),nan=1.5)

early=province & (((X-587)/104)**2+((Z-486)/82)**2+texture*.006<1)
late=province & (Z>337+texture*.47) & (Z<556+texture*.3) & (X<624+texture*.4)
times=[arrival(area,vent) for area,vent in zip([early,province,late],vents)]
assert times[1][512,512]<1 and np.any(times[1][(base<0)&(Z<465)]<=1)
channels=[np.where(t>1,255,np.rint(235*t)) for t in times]
Image.fromarray(np.stack(channels,axis=2).astype('uint8')).save(out/'columbia-flows.png')

# Present-day reference geography. Keep shared state edges only, so neither
# county lines nor a modern shoreline are drawn on the ancient landscape.
def project(points):
    ll=np.asarray(points)
    return np.rint(np.column_stack(((ll[:,0]+120)*69.5+534,
                                    (49-ll[:,1])*600/7+290))).astype('int32')

counties=json.loads(fetch('https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json','counties.json').read_text())
edges={}
border=np.zeros_like(x,dtype='uint8')
for f in counties['features']:
    state=f['id'][:2]
    if state not in ('53','41','16','30','06','32','56','49'): continue
    g=f['geometry']
    for poly in g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]:
        ring=list(map(tuple,poly[0]))
        for a,b in zip(ring,ring[1:]):
            if edges.setdefault(tuple(sorted((a,b))),state)!=state:
                cv2.line(border,*project([a,b]),1)
assert border.sum()>1500
# 49th parallel to the Strait of Georgia, then the international boundary
# through Haro Strait and the Strait of Juan de Fuca (generalized).
canada=project([(-112,49),(-123.32,49),(-123.25,48.84),
    (-123.01,48.76),(-123.22,48.61),(-123.15,48.42),(-123.42,48.23),
    (-124.01,48.3),(-124.73,48.49)])
# Close the estuary gap between the clipped coastal county polygons.
cv2.polylines(border,[project([(-123.57,46.25),(-123.8,46.24),(-124.08,46.26)])],False,1)

rivers=json.loads(fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_rivers_lake_centerlines.geojson','rivers.json').read_text())
river=np.zeros_like(border)
for f in rivers['features']:
    if f['properties'].get('name') in ('Columbia','Snake','Willamette'):
        cv2.polylines(river,[project(line) for line in f['geometry']['coordinates']],False,1)
cv2.polylines(river,[project([(-123.206,46.167),(-123.55,46.25),(-123.8,46.24),(-124.08,46.26)])],False,1)
# Approximate Channeled Scabland spillways: Grand Coulee, Moses Coulee,
# Cheney–Palouse and the basin outlets through Wallula Gap.
spill=np.zeros_like(border)
grand=[(-118.99,47.96),(-119.10,47.89),(-119.20,47.82),(-119.29,47.66),
       (-119.35,47.61),(-119.39,47.55),(-119.44,47.49),(-119.50,47.40),(-119.49,47.39)]
moses=[(-119.62,47.94),(-119.66,47.76),(-119.76,47.63),(-119.80,47.55),
       (-119.94,47.46),(-119.99,47.39),(-120.09,47.31)]
palouse=[(-118.28,46.96),(-118.31,46.86),(-118.28,46.75),(-118.23,46.66),
         (-118.223,46.663),(-118.20,46.62),(-118.22,46.59)]
branches=[
    grand+[(-119.54,47.23),(-119.76,47.08),(-119.96,46.83)],
    moses,
    [(-117.03,47.69),(-117.43,47.66),(-117.58,47.49),(-117.82,47.38),
     (-117.92,47.28),(-118.04,47.11)]+palouse,
    [(-117.58,47.49),(-118.02,47.5),(-118.32,47.38),(-118.49,47.36),
     (-118.66,47.17),(-119.05,47.08),(-119.32,46.83),(-119.02,46.25)],
    [(-116.23,48.14),(-116.56,47.98),(-116.82,47.76),(-117.03,47.69),
     (-117.43,47.66),(-117.85,47.75),(-118.17,47.88),(-118.7,47.89),(-118.99,47.96),(-119.62,47.94)],
    [(-118.22,46.59),(-118.6,46.57),(-119.02,46.25),(-118.94,46.04)],
    [(-119.96,46.83),(-119.55,46.66),(-119.32,46.83)]]
for line in branches:
    cv2.polylines(spill,[project(line)],False,1)
def distance(layer):
    return cv2.distanceTransform(1-layer,cv2.DIST_L2,5)
# Vary cross sections with the local valley shape. Preserve a continuous
# thalweg but avoid parallel, constant-width strips on either bank.
valley=np.clip((blur(relief,6)-relief)/440,-.4,.5)
width=np.clip(1+.23*valley+texture*.009,.67,1.46)
channel=blur(distance(river),.78)/width
g=np.minimum(255,14*blur(channel,.56))

# Glacial Lake Missoula: connected low ground upstream of the Clark Fork
# ice dam. Close the western outlet before tracing the high-water contour.
valleys=np.zeros_like(spill)
for arm in [
    [(-116.23,48.14),(-115.92,48.08),(-115.6,47.91),(-115.34,47.59),
     (-114.88,47.45),(-114.78,47.30),(-114.47,47.01),(-114,46.87),(-113.59,46.72)],
    [(-114.88,47.45),(-114.58,47.37),(-114.15,47.52),(-114.11,47.92)],
    [(-114,46.87),(-114.08,46.54),(-114.12,46.25)]]:
    cv2.polylines(valleys,[project(arm)],False,1)
radius=np.clip((lon+116.24)*32,4,23)
_,pools=cv2.connectedComponents(((relief<1280)&(distance(valleys)<radius)).astype('uint8'))
mx,mz=project([(-114,46.87)])[0]
assert pools[mz,mx]!=0
lake=blur(cv2.dilate((pools==pools[mz,mx]).astype(float),np.ones((3,3),'uint8')),1.1)
# Route from the dam through the Spokane valley, splitting across the
# plateau and converging at Wallula Gap. Include only downstream Columbia
# reaches, not every tributary in the geographic river mask.
route=spill.copy()
for line in [
    [(-118.02,47.5),(-118.21,47.25),(-118.44,47.09),(-118.28,46.96)],
    [(-118.66,47.17),(-118.82,46.95),(-118.92,46.66),(-119.14,46.5)],
    [(-118.7,47.89),(-118.56,47.68),(-118.49,47.36)]]:
    cv2.polylines(route,[project(line)],False,1)
cv2.polylines(route,[project([(-120.09,47.31),(-120.02,47.05),(-119.96,46.83)])],False,1)
outlet=[(-118.94,46.04),(-119.32,45.93),(-119.68,45.88),(-120.22,45.73),
        (-120.7,45.7),(-121.18,45.62),(-121.52,45.71),(-121.94,45.64),
        (-122.37,45.56),(-122.76,45.72),(-122.83,46.10),(-123.2,46.17),(-124.08,46.26)]
cv2.polylines(route,[project(outlet)],False,1)
route|=river & (distance(route)<11)
dist,nearest=distance_transform_edt(1-route,return_indices=True)
source=np.zeros_like(route)
sx,sz=project([branches[4][0]])[0]
source[sz,sx]=1
travel=arrival(dist<2,source>0)[tuple(nearest)]
assert travel[tuple(project([outlet[-1]])[0][::-1])]<1.1
# Broad, low Pasco Basin ponds behind the constriction. Compress the
# inundation on high ground and at the gorge, retaining a linked core.
pasco=np.exp(-((lon+119.14)/.51)**2-((lat-46.38)/.28)**2)
spread=(5+5*np.clip((lon+121)/2,0,1)+16*pasco)*width
bank=np.maximum(0,relief-blur(relief,8))/260
capacity=np.clip(1-(dist/spread)**1.5-bank*np.minimum(1,dist/5),0,1)
islands=np.clip((relief-blur(relief,4)-25)/70,0,1)*np.clip((dist-1)/4,0,1)
capacity=blur(capacity*(1-islands),.93)
delay=blur(np.clip(travel+.045*dist/spread,0,1),1.4)
# Concentrate bedrock incision in established canyons rather than cutting
# every inundated lowland to the same depth. Cross sections follow local
# valley relief; the flat bottom breaks sharply into receding basalt walls.
def gorge(line,radius):
    axis=np.zeros_like(route)
    cv2.polylines(axis,[project(line)],False,1)
    d=blur(distance(axis),.75)/(radius*np.clip(1+valley*.55+texture*.005,.75,1.24))
    bank=np.clip((d-.35)/.72,0,1)
    return (1-bank*bank*(3-2*bank))*(.78+.22*np.clip(valley*4,0,1))

# The lower coulee below Dry Falls and the cataract at Palouse Falls
# retain a step across the channel, not a drop along both banks.
dry=np.clip((47.615-lat)*42+.18*texture/30,0,1)
falls=np.clip((46.68-lat)*48,0,1)
canyon=np.maximum.reduce([gorge(grand,4.9)*(.61+.39*dry),
                          gorge(moses,3.9)*.82,gorge(palouse,3.5)*(.48+.52*falls)])
# Wallula Gap and the Columbia Gorge already have graded riverbeds.
# Narrow their banks along the actual river, preserving the water level.
wallula=np.exp(-((lon+118.96)/.17)**2-((lat-46.02)/.135)**2)
gorge_reach=np.clip((lon+122.5)*3,0,1)*np.clip((-lon-120.78)*3,0,1)
gorge_reach*=np.exp(-((lat-45.65)/.3)**2)
constriction=np.maximum(wallula,gorge_reach)
g+=constriction*(np.clip((g-24)*2.5+20,0,255)-g)
# Inundation is not equivalent to stripping: the Pasco Basin ponded
# behind Wallula Gap and retained deposits. Leave loess islands between
# the more deeply swept channels. Encode stripping below 192, incision
# above it, keeping alpha high enough to preserve RGB on canvas.
roughness=blur(relief,5)-relief
scour=np.clip(.76+roughness/230+texture*.013,.15,1)
scour*=1-.83*pasco
scour=np.maximum(scour,np.maximum(constriction,blur((canyon>0).astype(float),1.6)))
profile=128+64*scour+63*canyon
flood=np.stack([delay,capacity,lake,profile/255],axis=2)
Image.fromarray(np.rint(flood*255).astype('uint8')).save(out/'columbia-missoula.png')
# No Columbia drainage crosses the Puget Lowland. Reuse that part of the
# channel field for bathymetry rather than binding a second regional atlas.
g=np.where(salish,255*(1-inlet),g)
# A broad, weathered contact avoids carrying the survey polygon's hard edge
# through modern vegetation, loess and the newly incised river banks. Reserve
# the upper half of alpha so even dry pixels retain their RGB data in canvas.
contact=blur(province.astype(float),3.2)
# Distance to the actual line segments avoids stair steps on open water.
boundary=distance(border)
for a,b in zip(canada,canada[1:]):
    dx,dz=b-a
    u=np.clip(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz),0,1)
    boundary=np.minimum(boundary,np.hypot(x-a[0]-u*dx,z-a[1]-u*dz))
geo=np.stack([np.minimum(255,boundary*31),g,np.clip(relief/15,0,255),
              128+127*contact],axis=2)
Image.fromarray(geo.astype('uint8')).save(out/'columbia-geography.png')
