"""Two-panel, range-addressable synthetic Cue fixture. Silent by default."""
import re
import subprocess
import tempfile
from pathlib import Path


def movie_bytes(tone=False):
    with tempfile.TemporaryDirectory() as tmp:
        movie=Path(tmp)/'tiles.mp4'
        import shutil
        if not shutil.which('ffmpeg'):
            generator=Path(__file__).with_name('apple-test-video.swift')
            subprocess.run(['swift',str(generator),str(movie)],check=True,timeout=150)
            if tone:
                import math, struct, wave
                target=Path(tmp)/'tone.mp4'
                wav=Path(tmp)/'level.wav'
                with wave.open(str(wav),'wb') as test:
                    test.setparams((1,2,48000,0,'NONE',''))
                    second=b''.join(struct.pack('<h',round(1400*math.sin(i*math.tau*620/48000)))
                                    for i in range(48000))
                    test.writeframes(second*10)
                combine=generator.with_name('apple-test-audio.swift')
                subprocess.run(['swift',str(combine),str(movie),str(wav),str(target)],check=True,timeout=150)
                return target.read_bytes()
        else:
            sound=['-f','lavfi','-i','sine=f=620:r=48000:d=10','-af','volume=0.34','-c:a','aac'] if tone else ['-an']
            subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i',
                "color=c=red:s=384x192:d=10:r=12,drawbox=x=192:w=192:h=192:c=blue:t=fill,drawbox=x=0:w=192:h=192:c=lime:t=fill:enable='gte(t,5)'",
                *sound,'-c:v','libx264','-g','12','-movflags','+faststart','-pix_fmt','yuv420p',str(movie)],check=True)
        return movie.read_bytes()

def movie_scene():
    def model(key,x):
        return dict(id=key,type='moving_LED',model_path='/stage-demo/tile.gltf',material_id='emissive',
            instances=[dict(pos=[x,4,-10],rot=[0,0,0],scale=[8,8,1])])

    markers=[dict(id='m0',time=0,cueId='a'),dict(id='missing',time=2,cueId='gone'),dict(id='m1',time=4,cueId='b',duration=2)]
    return dict(
        stageObjects=[model('left',-4),model('right',4)],
        contentTextures=[dict(id='film',name='test clip',type='r2_video',file_path='/fixture-rigs.mp4',timelineCues=[])],
        activeContentId='film',gdriveVideos=[dict(id='film',filename='test.mp4',timelineCues=markers)],
        views=[dict(id='front',name='front',order=0,camera=dict(position=[0,4,10],target=[0,4,-10],fov=44))],
        activeViewId='front',
        rigs=[dict(id='lift',name='升降測試',targetType='object',targetId='right',type='translation',axis='y',
            min=0,max=2,defaultValue=0)],
        cues=[dict(id='a',name='低位',order=0,transforms=[],rigValues={'lift':0}),
              dict(id='b',name='高位',order=1,transforms=[],rigValues={'lift':2})],
        ledLayouts=[dict(id='uv',name='left right',canvasWidth=384,canvasHeight=192,
            rects=[dict(objectId=k,x=i*192,y=0,w=192,h=192,enabled=True) for i,k in enumerate(['left','right'])])],
        activeLedLayoutId='uv',videoPlaying=False)

def make_video(origin):
    video=movie_bytes()
    def local(route):
        req=route.request
        if req.url==origin+'/fixture-rigs.mp4':
            match=re.fullmatch(r'bytes=(\d+)-(\d*)',req.headers.get('range',''))
            headers={'Accept-Ranges':'bytes','Content-Type':'video/mp4'}
            start,end=0,len(video)-1
            if match:
                start=int(match[1])
                if match[2]:end=min(end,int(match[2]))
                headers['Content-Range']=f'bytes {start}-{end}/{len(video)}'
            route.fulfill(status=206 if match else 200,headers=headers,body=video[start:end+1])
        elif req.url.startswith(origin+'/'):route.continue_()
        else:route.abort()
    return movie_scene(), local
