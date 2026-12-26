// Fit an oriented rectangle to the XZ hull of the actual transformed mesh.
// The longest side is its local X. Use a bounded orientation search for very
// dense curved hulls and flag these as approximations in the local report.
function planBounds(points) {
    if (!points.length) return null;
    const sorted = points.slice().sort((a,b)=>a[0]-b[0] || a[2]-b[2]);
    const cross = (a,b,c) => (b[0]-a[0])*(c[2]-a[2]) - (b[2]-a[2])*(c[0]-a[0]);
    function chain(start,step) {
        const out=[];
        for (let i=start; i>=0 && i<sorted.length; i+=step) {
            const p=sorted[i];
            while (out.length>1 && cross(out.at(-2),out.at(-1),p)<=0) out.pop();
            out.push(p);
        }
        out.pop();
        return out;
    }
    const hull=chain(0,1).concat(chain(sorted.length-1,-1));
    let best;
    const stride=Math.max(1,Math.ceil(hull.length/720));
    for (let i=0;i<hull.length;i+=stride) {
        const a=hull[i], b=hull[(i+1)%hull.length];
        const length=Math.hypot(b[0]-a[0],b[2]-a[2]);
        if (!length) continue;
        const c=(b[0]-a[0])/length,s=(b[2]-a[2])/length;
        let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
        for(const p of hull) {
            const x=p[0]*c+p[2]*s,z=-p[0]*s+p[2]*c;
            x0=Math.min(x0,x); x1=Math.max(x1,x);
            z0=Math.min(z0,z); z1=Math.max(z1,z);
        }
        let width=x1-x0, depth=z1-z0, yaw=-Math.atan2(s,c)*180/Math.PI;
        if(depth>width) {
            [width,depth]=[depth,width];
            yaw-=90;
        }
        yaw=(yaw+450)%180-90;
        const area=width*depth;
        if (best && (area>best.area+1e-8 || (Math.abs(area-best.area)<1e-8 && Math.abs(yaw)>=Math.abs(best.yaw)))) continue;
        best={
            center:[(c*(x0+x1)-s*(z0+z1))/2,(s*(x0+x1)+c*(z0+z1))/2],
            width,depth,yaw,area,approximate:stride>1,
        };
    }
    return best ?? null;
}
module.exports = {planBounds};
