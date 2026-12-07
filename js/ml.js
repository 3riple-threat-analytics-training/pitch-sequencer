// ── Pitch Sequencer ML Engine ──
// K-means clustering for pitcher tendency analysis
// Runs client-side after each game using accumulated Firestore data

// ── Core K-means implementation ──
function kMeans(vectors,k,maxIter){
  if(!vectors||!vectors.length||k<=0) return {centroids:[],assignments:[]};
  k=Math.min(k,vectors.length);
  const dim=vectors[0].length;
  // Initialize centroids randomly from data points
  const shuffled=vectors.slice().sort(function(){return Math.random()-0.5;});
  let centroids=shuffled.slice(0,k).map(function(v){return v.slice();});
  let assignments=new Array(vectors.length).fill(0);
  for(let iter=0;iter<(maxIter||20);iter++){
    // Assign each vector to nearest centroid
    let changed=false;
    vectors.forEach(function(v,i){
      let minDist=Infinity,minIdx=0;
      centroids.forEach(function(c,ci){
        let dist=0;
        for(let d=0;d<dim;d++) dist+=(v[d]-c[d])*(v[d]-c[d]);
        if(dist<minDist){minDist=dist;minIdx=ci;}
      });
      if(assignments[i]!==minIdx){assignments[i]=minIdx;changed=true;}
    });
    if(!changed) break;
    // Recalculate centroids
    const newCentroids=Array.from({length:k},function(){return new Array(dim).fill(0);});
    const counts=new Array(k).fill(0);
    vectors.forEach(function(v,i){
      const ci=assignments[i];
      counts[ci]++;
      for(let d=0;d<dim;d++) newCentroids[ci][d]+=v[d];
    });
    newCentroids.forEach(function(c,ci){
      if(counts[ci]>0) for(let d=0;d<dim;d++) c[d]/=counts[ci];
    });
    centroids=newCentroids;
  }
  return {centroids,assignments};
}

// ── Feature extraction ──
function buildCountVectors(games){
  // Each vector represents pitch usage in each count
  const counts=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-0','3-1','3-2'];
  const pitchKeys=['4FB','2FB','SL','CH','CB','SP','CT','SK','FK','SWP','SCR','KN'];
  return games.map(function(g){
    const vec=[];
    counts.forEach(function(ct){
      const ctData=g.countTendencies&&g.countTendencies[ct]||{};
      const total=Object.values(ctData).reduce(function(a,b){return a+b;},0)||1;
      pitchKeys.forEach(function(pk){
        vec.push((ctData[pk]||0)/total);
      });
    });
    return vec;
  });
}

function buildZoneVectors(games){
  const zones=['TL','TM','TR','ML','MM','MR','BL','BM','BR',
    'TL-CRN','TOP-EDG','TR-CRN','LFT-EDG','RGT-EDG',
    'BL-CRN','BOT-EDG','BR-CRN','CUL','CUM','CUR',
    'CLO-L','CLO-M','CLO-R','CIN','COUT'];
  return games.map(function(g){
    const zm=g.zoneMap||{};
    const total=Object.values(zm).reduce(function(a,b){return a+b;},0)||1;
    return zones.map(function(z){return (zm[z]||0)/total;});
  });
}

function buildSequenceVectors(games){
  const pitchKeys=['4FB','2FB','SL','CH','CB','SP','CT','SK','FK','SWP','SCR','KN'];
  return games.map(function(g){
    const seqs=g.sequences||{};
    const vec=[];
    pitchKeys.forEach(function(prev){
      const total=pitchKeys.reduce(function(s,next){
        return s+(seqs[prev+'->'+next]||0);
      },0)||1;
      pitchKeys.forEach(function(next){
        vec.push((seqs[prev+'->'+next]||0)/total);
      });
    });
    return vec;
  });
}

// ── Weight computation ──
function computeMLWeights(games){
  if(!games||games.length<2) return null;
  const pitchKeys=['4FB','2FB','SL','CH','CB','SP','CT','SK','FK','SWP','SCR','KN'];
  const counts=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-0','3-1','3-2'];
  const zones=['TL','TM','TR','ML','MM','MR','BL','BM','BR'];

  // ── Smoothing settings (tested Oct 14 2026 on 64 games) ──
  // ML_SMOOTHING: how many pitches of evidence a count needs before its own
  // numbers outweigh the pitcher's overall mix. Prevents "100% from 1 pitch".
  // ML_RECENCY: weight per game back in time (0.95 = last game 1.0, 10 games ago 0.60).
  const ML_SMOOTHING=16;
  const ML_RECENCY=0.95;
  const nGames=games.length;
  function gameWeight(i){return Math.pow(ML_RECENCY,nGames-1-i);}

  // ── Overall pitch mix (recency weighted) — the prior for everything else ──
  const mixAgg={};
  games.forEach(function(g,i){
    const w=gameWeight(i);
    Object.entries(g.pitchMix||{}).forEach(function(e){
      mixAgg[e[0]]=(mixAgg[e[0]]||0)+e[1]*w;
    });
  });
  const mixTotal=pitchKeys.reduce(function(s,pk){return s+(mixAgg[pk]||0);},0);
  const overallMix={};
  pitchKeys.forEach(function(pk){
    overallMix[pk]=mixTotal>0?(mixAgg[pk]||0)/mixTotal:1/pitchKeys.length;
  });
  function smooth(agg){
    const total=pitchKeys.reduce(function(s,pk){return s+(agg[pk]||0);},0);
    const out={};
    pitchKeys.forEach(function(pk){
      out[pk]=((agg[pk]||0)+ML_SMOOTHING*overallMix[pk])/(total+ML_SMOOTHING);
    });
    return out;
  }

  // ── Count weights ──
  // Recency-weighted count tendencies, smoothed toward the overall mix
  const countWeights={};
  counts.forEach(function(ct){
    const agg={};
    games.forEach(function(g,i){
      const w=gameWeight(i);
      const ctData=g.countTendencies&&g.countTendencies[ct]||{};
      Object.entries(ctData).forEach(function(e){
        agg[e[0]]=(agg[e[0]]||0)+e[1]*w;
      });
    });
    countWeights[ct]=smooth(agg);
  });

  // ── Zone weights ──
  // How often pitcher attacks each zone — higher = batter looks there more
  const zoneAgg={};
  games.forEach(function(g){
    Object.entries(g.zoneMap||{}).forEach(function(e){
      zoneAgg[e[0]]=(zoneAgg[e[0]]||0)+e[1];
    });
  });
  // Total over the 9 inner zones only, so weights average 1.0 (was all 25 zones)
  const zoneTotal=zones.reduce(function(s,z){return s+(zoneAgg[z]||0);},0)||1;
  const zoneWeights={};
  zones.forEach(function(z){
    // Scale: zones used more than average get weight > 1, less get weight < 1
    const freq=(zoneAgg[z]||0)/zoneTotal;
    const expected=1/zones.length;
    zoneWeights[z]=Math.max(0.3,Math.min(2.5,freq/expected));
  });

  // ── Sequence weights ──
  // After each pitch type, what does this pitcher throw next?
  const sequenceWeights={};
  pitchKeys.forEach(function(prev){
    const agg={};
    games.forEach(function(g,i){
      const w=gameWeight(i);
      const seqs=g.sequences||{};
      pitchKeys.forEach(function(next){
        const key=prev+'->'+next;
        if(seqs[key]) agg[next]=(agg[next]||0)+seqs[key]*w;
      });
    });
    const total=Object.values(agg).reduce(function(a,b){return a+b;},0);
    if(total>0) sequenceWeights[prev]=smooth(agg);
  });

  // ── First pitch weights ──
  const fpAgg={};
  games.forEach(function(g){
    Object.entries(g.firstPitches||{}).forEach(function(e){
      fpAgg[e[0]]=(fpAgg[e[0]]||0)+e[1];
    });
  });
  const fpTotal=Object.values(fpAgg).reduce(function(a,b){return a+b;},0)||1;
  const firstPitchWeights={};
  pitchKeys.forEach(function(pk){
    firstPitchWeights[pk]=(fpAgg[pk]||0)/fpTotal;
  });

  // ── Confidence score ──
  // Increases with more games: 0 at 1 game, ~0.85 at 10+ games
  const confidence=Math.min(0.85,Math.max(0,(games.length-1)/10));

  // ── K-means on count vectors for pattern clusters ──
  let countClusters=null;
  try{
    if(games.length>=3){
      const countVecs=buildCountVectors(games);
      const k=Math.min(3,Math.floor(games.length/2));
      countClusters=kMeans(countVecs,k,20);
    }
  }catch(e){console.warn('K-means count clustering failed:',e);}

  // ── Zone cluster analysis ──
  // Find the pitcher's most predictable zone patterns
  const hotZones=Object.entries(zoneAgg)
    .filter(function(e){return zones.includes(e[0]);})
    .sort(function(a,b){return b[1]-a[1];})
    .slice(0,3)
    .map(function(e){return e[0];});

  const coldZones=Object.entries(zoneAgg)
    .filter(function(e){return zones.includes(e[0]);})
    .sort(function(a,b){return a[1]-b[1];})
    .slice(0,3)
    .map(function(e){return e[0];});

  // ── Velocity profiling ──
  const profile=typeof getProfile==='function'?getProfile():null;
  const maxVelocity=profile?profile.maxVelocity||75:75;

  // Collect all velocities across all games
  const allVelos=[];
  games.forEach(function(g){
    (g.velocities||[]).forEach(function(v){if(v>0) allVelos.push(v);});
  });

  // Velocity by pitch type
  const veloByType={};
  games.forEach(function(g){
    Object.entries(g.veloByPitchType||{}).forEach(function(e){
      const pk=e[0];
      if(!veloByType[pk]) veloByType[pk]=[];
      e[1].forEach(function(v){if(v>0) veloByType[pk].push(v);});
    });
  });

  // Calculate mean and stdDev
  function mean(arr){
    if(!arr.length) return 0;
    return arr.reduce(function(a,b){return a+b;},0)/arr.length;
  }
  function stdDev(arr){
    if(arr.length<2) return 0;
    const m=mean(arr);
    return Math.sqrt(arr.reduce(function(s,v){return s+(v-m)*(v-m);},0)/arr.length);
  }

  // Overall velocity stats normalized to max velocity
  const allVeloMean=mean(allVelos);
  const allVeloStdDev=stdDev(allVelos);

  // Per pitch type stats
  const pitchTypeVeloStats={};
  Object.entries(veloByType).forEach(function(e){
    const pk=e[0],vArr=e[1];
    pitchTypeVeloStats[pk]={
      mean:mean(vArr),
      meanPct:mean(vArr)/maxVelocity,
      stdDev:stdDev(vArr),
      count:vArr.length
    };
  });

  // Speed differential between pitch types
  const speedDifferential={};
  const pitchTypeKeys=Object.keys(pitchTypeVeloStats);
  pitchTypeKeys.forEach(function(prev){
    pitchTypeKeys.forEach(function(next){
      if(prev===next) return;
      const prevMean=pitchTypeVeloStats[prev].mean;
      const nextMean=pitchTypeVeloStats[next].mean;
      const gap=prevMean-nextMean;
      if(gap>0){
        speedDifferential[prev+'->'+next]={
          avgGap:gap,
          avgGapPct:gap/maxVelocity,
          // Consistency: lower stdDev on gap = more consistent differential
          consistency:Math.max(0,1-(pitchTypeVeloStats[next].stdDev/Math.max(1,gap)))
        };
      }
    });
  });

  // Fatigue curve — split velocities into thirds by pitch order
  const fatigueCurve=(function(){
    const allPitchVelos=[];
    games.forEach(function(g){
      (g.velocities||[]).forEach(function(v,i){
        if(v>0) allPitchVelos.push({v,i});
      });
    });
    // Normalize pitch index to 0-1 across game length
    const avgGameLength=allPitchVelos.length/Math.max(1,games.length);
    const early=[],mid=[],late=[];
    games.forEach(function(g){
      const vArr=g.velocities||[];
      const len=vArr.length||1;
      vArr.forEach(function(v,i){
        if(v<=0) return;
        const pct=i/len;
        if(pct<0.33) early.push(v);
        else if(pct<0.66) mid.push(v);
        else late.push(v);
      });
    });
    const earlyMean=mean(early)||allVeloMean;
    const midMean=mean(mid)||allVeloMean;
    const lateMean=mean(late)||allVeloMean;
    return {
      earlyGameMean:earlyMean,
      earlyGamePct:earlyMean/maxVelocity,
      midGameMean:midMean,
      midGamePct:midMean/maxVelocity,
      lateGameMean:lateMean,
      lateGamePct:lateMean/maxVelocity,
      totalDrop:earlyMean-lateMean,
      totalDropPct:(earlyMean-lateMean)/maxVelocity
    };
  })();

  // Velocity variation score — how intentionally does pitcher vary speed?
  // High stdDev relative to mean = more variation = harder to time
  const variationScore=Math.min(1,allVeloStdDev/Math.max(1,allVeloMean)*5);
  // Count intentional drops — pitches >8% below pitcher's own average
  const intentionalDropThreshold=allVeloMean*0.92;
  const intentionalDrops=allVelos.filter(function(v){
    return v<intentionalDropThreshold;
  }).length;
  const intentionalDropRate=allVelos.length>0?intentionalDrops/allVelos.length:0;

  const velocityProfile={
    maxVelocity,
    allPitches:{
      mean:allVeloMean,
      meanPct:allVeloMean/maxVelocity,
      stdDev:allVeloStdDev,
      count:allVelos.length
    },
    pitchTypeStats:pitchTypeVeloStats,
    speedDifferential,
    fatigueCurve,
    velocityVariation:{
      variationScore,
      intentionalDrops,
      intentionalDropRate,
      // Reward multiplier: high variation = batter contact penalty
      rewardMultiplier:Math.max(0.75,1-variationScore*0.25*confidence)
    }
  };

  return {
    countWeights,
    zoneWeights,
    sequenceWeights,
    firstPitchWeights,
    hotZones,
    coldZones,
    velocityProfile,
    confidence,
    gamesAnalyzed:games.length,
    ageGroup:games[games.length-1].ageGroup||'unknown',
    computedAt:Date.now()
  };
}

// ── Main entry point ──
async function runMLUpdate(){
  try{
    const profile=typeof getProfile==='function'?getProfile():null;
    // debug removed
    if(!profile) return;
    // Normalize legacy age group keys
    const ageGroupMap={'youth':'rec12','hs':'hsvar','hsrec':'hsvar'};
    const rawAgeGroup=profile.ageGroup||'rec12';
    const currentAgeGroup=ageGroupMap[rawAgeGroup]||rawAgeGroup;
    // debug removed
    // Load games from Firestore if signed in, else use localStorage
    let games=[];
    if(typeof fbCurrentUser==='function'&&fbCurrentUser()&&
       typeof fbLoadGamesByAgeGroup==='function'){
      const result=await fbLoadGamesByAgeGroup(currentAgeGroup);
      if(result.success) games=result.data;
    }
    // Fallback to localStorage
    if(!games.length){
      const raw=localStorage.getItem('pitchseq-game-history');
      const allGames=raw?JSON.parse(raw):[];
      games=allGames.filter(function(g){
      const gAgeGroup=ageGroupMap[g.ageGroup]||g.ageGroup;
      return gAgeGroup===currentAgeGroup;
    });
    }
    if(games.length<2){
      window._mlWeights=null;
      return;
    }
    const weights=computeMLWeights(games);
    window._mlWeights=weights;
    // Cache in localStorage for offline use
    localStorage.setItem('pitchseq-ml-weights',JSON.stringify(weights));
    console.log('ML model updated:',games.length,'games analyzed, confidence:',
      Math.round(weights.confidence*100)+'%');
  }catch(e){
    console.warn('ML update failed:',e);
    // Try loading cached weights
    try{
      const cached=localStorage.getItem('pitchseq-ml-weights');
      if(cached) window._mlWeights=JSON.parse(cached);
    }catch(e2){}
  }
}

// ── Load cached weights on startup ──
(function(){
  try{
    const cached=localStorage.getItem('pitchseq-ml-weights');
    if(cached){
      window._mlWeights=JSON.parse(cached);
      // debug removed
    }
  }catch(e){}
})();
// ── ML part 3: the scouting report (ml-scouting-design.md §4-§5a, §8 part 3) ──
// Learns ONE player's habits from his own games: pitch type and location (zone, height,
// side) by count, the first pitch (count 0-0), and the next pitch after the last one or
// two pitches of the at-bat. Layered smoothing: each situation is pulled toward the
// broader one (count -> all counts -> his whole mix). Report only: no outcome uses it yet.
// Starting values, unverified (to be tuned in parts 3-4):
const SCOUT_K=8;                 // smoothing strength, in pitches
const SCOUT_RECENCY=0.97;        // weight of a game per newer game after it
const SCOUT_TRUST_PITCHES=600;   // full data trust at this many (weighted) pitches
const SCOUT_MIN_REPEATS=5;       // a habit is listed only after this many pitches
const SCOUT_CHECK_GAMES=10;      // the self-check scores his last 10 games
const SCOUT_MAX_GAMES=150;       // only the newest 150 games are used
const SCOUT_EPS=0.001;           // smallest probability used when scoring
const SCOUT_BLIND_H={up:1/3,middle:1/3,down:1/3},SCOUT_BLIND_S={L:1/3,M:1/3,R:1/3};
const SCOUT_STRIKES=['CALLED STRIKE','SWING & MISS','STRIKE','CHECK SWING (STRIKE)'];
const SCOUT_AB_END=['STRIKEOUT','WALK','SINGLE','DOUBLE','TRIPLE','HOME RUN',
  'GROUND OUT','POP FLY'];
function scoutHeight(zk){
  const p=ZPOS[zk];if(!p) return null;
  return p.y>Y_MID+SQ/2?'up':(p.y<Y_MID-SQ/2?'down':'middle');
}
// Side by position (x), named like the zone keys' columns: L (x<0), M, R (x>0).
function scoutSide(zk){
  const p=ZPOS[zk];if(!p) return null;
  return p.x<-ZW/6?'L':(p.x>ZW/6?'R':'M');
}
function scoutAdd(tab,key,val,w){
  if(!val||!(w>0)) return;
  const t=tab[key]||(tab[key]={});t[val]=(t[val]||0)+w;
}
// The pitches of one saved at-bat, in order, with the count before each pitch.
// Games from v80-v83 have no count per pitch: it is rebuilt from the outcomes.
function scoutAtBatEvents(ab){
  let b=0,s=0;const ev=[];
  (ab&&ab.p||[]).forEach(function(q,i){
    const o=Array.isArray(q)?{pk:q[0],zk:q[2],out:q[3]}:(q||{});
    ev.push({c:o.c||(b+'-'+s),pk:o.pk,zk:o.zk,
      p1:i>0?ev[i-1].pk:null,p2:i>1?ev[i-2].pk:null,
      z1:i>0?ev[i-1].zk:null,z2:i>1?ev[i-2].zk:null});
    const out=o.out||'';
    if(out==='BALL'||out==='CHECK SWING (BALL)') b=Math.min(3,b+1);
    else if(SCOUT_STRIKES.includes(out)) s=Math.min(2,s+1);
    else if(out.indexOf('FOUL')===0&&s<2) s++;
  });
  return ev;
}
function scoutHasData(g){
  return !!(g&&((Array.isArray(g.batterAtBats)&&g.batterAtBats.length)||g.countTendencies));
}
// Adds one game to the tables with weight w. Each game counts once, from its best source:
// the at-bats in order (v80+) when present, else the old per-game totals.
function scoutAddGame(T,g,w){
  T.games++;
  if(Array.isArray(g.batterAtBats)&&g.batterAtBats.length){
    T.ordered++;
    g.batterAtBats.forEach(function(ab){
      scoutAtBatEvents(ab).forEach(function(e){
        scoutAdd(T.type,e.c,e.pk,w);scoutAdd(T.type,'*',e.pk,w);
        scoutAdd(T.zone,e.c,e.zk,w);scoutAdd(T.zone,'*',e.zk,w);
        if(e.p1) scoutAdd(T.next1,e.p1,e.pk,w);
        if(e.p2) scoutAdd(T.next2,e.p2+'|'+e.p1,e.pk,w);
        scoutAddLocSeq(T,e,w);
        if(e.pk) T.pitches+=w;
      });
    });
    return;
  }
  const ct=g.countTendencies||{};
  Object.keys(ct).forEach(function(c){Object.keys(ct[c]).forEach(function(pk){
    const n=ct[c][pk]*w;scoutAdd(T.type,c,pk,n);scoutAdd(T.type,'*',pk,n);T.pitches+=n;
  });});
  const cz=g.countPitchZoneOutcomes||{};
  Object.keys(cz).forEach(function(c){Object.keys(cz[c]).forEach(function(pk){
    Object.keys(cz[c][pk]).forEach(function(o){Object.keys(cz[c][pk][o]).forEach(function(zk){
      const n=cz[c][pk][o][zk]*w;scoutAdd(T.zone,c,zk,n);scoutAdd(T.zone,'*',zk,n);
    });});
  });});
  // Old next-pitch totals also linked one at-bat's last pitch to the next one's first:
  // those (previous outcome ends the at-bat) are skipped.
  const cs=g.countSequences||{};
  Object.keys(cs).forEach(function(c){Object.keys(cs[c]).forEach(function(p1){
    Object.keys(cs[c][p1]).forEach(function(o){
      if(SCOUT_AB_END.includes(o)) return;
      Object.keys(cs[c][p1][o]).forEach(function(pk){scoutAdd(T.next1,p1,pk,cs[c][p1][o][pk]*w);});
    });
  });});
}
// Location sequences (v80+ games only): height and side after the last one or two pitches.
function scoutAddLocSeq(T,e,w){
  [['H',scoutHeight],['S',scoutSide]].forEach(function(x){
    const v=e.zk&&x[1](e.zk),a=e.z1&&x[1](e.z1),b=e.z2&&x[1](e.z2);
    if(!v||!a) return;
    scoutAdd(T['next'+x[0]+'1'],a,v,w);
    if(b) scoutAdd(T['next'+x[0]+'2'],b+'|'+a,v,w);
  });
}
// Tables from a list of games (oldest first); the newest game has weight 1.
// arsenal: his pitch types; the blind guess ("knows nothing") is every table's starting point.
function scoutTables(games,arsenal){
  const T={type:{},zone:{},next1:{},next2:{},nextH1:{},nextH2:{},nextS1:{},nextS2:{},
    pitches:0,games:0,ordered:0,arsenal:arsenal||[]};
  const n=games.length;
  games.forEach(function(g,j){scoutAddGame(T,g,Math.pow(SCOUT_RECENCY,n-1-j));});
  return T;
}
// Smoothed distribution: counts pulled toward the parent distribution with strength k.
function scoutDist(counts,parent,k){
  counts=counts||{};parent=parent||{};
  let n=0;Object.keys(counts).forEach(function(v){n+=counts[v];});
  const keys={};Object.keys(parent).concat(Object.keys(counts)).forEach(function(v){keys[v]=1;});
  const out={};const tot=n+k;if(!(tot>0)) return out;
  Object.keys(keys).forEach(function(v){out[v]=((counts[v]||0)+k*(parent[v]||0))/tot;});
  return out;
}
function scoutUniform(tab){
  const ks=Object.keys(tab||{});const out={};ks.forEach(function(v){out[v]=1/ks.length;});
  return out;
}
function scoutGroup(tab,fn){
  const out={};Object.keys(tab||{}).forEach(function(zk){
    const g=fn(zk);if(g) out[g]=(out[g]||0)+tab[zk];
  });
  return out;
}
// The batter's view of the next pitch's type: the count first; then the last pitch and the
// last two pitches raise or lower each type by how much more (or less) often it follows them
// than usual, so the count's information is kept.
function scoutTypeDist(T,c,p1,p2){
  const all=scoutDist(T.type['*'],scoutBlindType(T,T.arsenal),1);
  const d=scoutDist(T.type[c],all,SCOUT_K);
  if(!p1) return d;
  const n1=scoutDist(T.next1[p1],all,SCOUT_K);
  const n2=p2?scoutDist(T.next2[p2+'|'+p1],n1,SCOUT_K):n1;
  const out={};let tot=0;
  Object.keys(d).forEach(function(v){
    out[v]=d[v]*((n2[v]||0)/Math.max(SCOUT_EPS,all[v]||0));tot+=out[v];
  });
  if(!(tot>0)) return d;
  Object.keys(out).forEach(function(v){out[v]/=tot;});
  return out;
}
// Location by count: fn = null (exact zone), scoutHeight or scoutSide.
function scoutLocDist(T,c,fn){
  const g=function(t){return fn?scoutGroup(t,fn):(t||{});};
  const base=fn===scoutHeight?SCOUT_BLIND_H
    :(fn===scoutSide?SCOUT_BLIND_S:scoutUniform(g(T.zone['*'])));
  const all=scoutDist(g(T.zone['*']),base,1);
  return scoutDist(g(T.zone[c]),all,SCOUT_K);
}
// Height or side by count, then raised or lowered by what usually follows the last one or
// two pitches' height or side (same idea as for the pitch type).
function scoutLocSeqDist(T,c,fn,z1,z2){
  const d=scoutLocDist(T,c,fn);
  const a=z1&&fn(z1),b=z2&&fn(z2);if(!a) return d;
  const x=fn===scoutHeight?'H':'S';
  const all=scoutLocDist(T,'*',fn);
  const n1=scoutDist(T['next'+x+'1'][a],all,SCOUT_K);
  const n2=b?scoutDist(T['next'+x+'2'][b+'|'+a],n1,SCOUT_K):n1;
  const out={};let tot=0;
  Object.keys(d).forEach(function(v){
    out[v]=d[v]*((n2[v]||0)/Math.max(SCOUT_EPS,all[v]||0));tot+=out[v];
  });
  if(!(tot>0)) return d;
  Object.keys(out).forEach(function(v){out[v]/=tot;});
  return out;
}
// The blind guess is a batter who knows nothing about this pitcher: every pitch type of his
// arsenal equally likely, and every height and side equally likely.
function scoutBlindType(T,arsenal){
  const ks={};(arsenal||[]).concat(Object.keys(T.type['*']||{})).forEach(function(v){ks[v]=1;});
  return scoutUniform(ks);
}
function scoutLoss(d,v,n){return -n*Math.log(Math.max(SCOUT_EPS,(d&&d[v])||0));}
// How well tables T (from earlier games) predict game g, against the blind guess.
// mix/locMix: a batter who knows only his overall mix (no count, no sequence).
function scoutScoreGame(T,g,arsenal){
  const L={type:0,typeBlind:0,typeMix:0,loc:0,locBlind:0,locMix:0,locCount:0,n:0};
  const bt=scoutBlindType(T,arsenal),bh=SCOUT_BLIND_H,bs=SCOUT_BLIND_S;
  const mt=scoutDist(T.type['*'],bt,1);
  const mh=scoutLocDist(T,'*',scoutHeight),ms=scoutLocDist(T,'*',scoutSide);
  const addLoc=function(c,zk,n,z1,z2){
    const h=scoutHeight(zk),s=scoutSide(zk);if(!h||!s) return;
    L.loc+=scoutLoss(scoutLocSeqDist(T,c,scoutHeight,z1,z2),h,n)
      +scoutLoss(scoutLocSeqDist(T,c,scoutSide,z1,z2),s,n);
    L.locBlind+=scoutLoss(bh,h,n)+scoutLoss(bs,s,n);
    L.locMix+=scoutLoss(mh,h,n)+scoutLoss(ms,s,n);
    // by count only (no location sequences): what the batter uses (ML part 4, Nov 20)
    L.locCount+=scoutLoss(scoutLocDist(T,c,scoutHeight),h,n)
      +scoutLoss(scoutLocDist(T,c,scoutSide),s,n);
  };
  if(Array.isArray(g.batterAtBats)&&g.batterAtBats.length){
    g.batterAtBats.forEach(function(ab){scoutAtBatEvents(ab).forEach(function(e){
      if(!e.pk) return;
      L.type+=scoutLoss(scoutTypeDist(T,e.c,e.p1,e.p2),e.pk,1);
      L.typeBlind+=scoutLoss(bt,e.pk,1);L.typeMix+=scoutLoss(mt,e.pk,1);L.n++;
      if(e.zk) addLoc(e.c,e.zk,1,e.z1,e.z2);
    });});
    return L;
  }
  const ct=g.countTendencies||{};
  Object.keys(ct).forEach(function(c){Object.keys(ct[c]).forEach(function(pk){
    const n=ct[c][pk];
    L.type+=scoutLoss(scoutTypeDist(T,c,null,null),pk,n);L.typeBlind+=scoutLoss(bt,pk,n);
    L.typeMix+=scoutLoss(mt,pk,n);L.n+=n;
  });});
  const cz=g.countPitchZoneOutcomes||{};
  Object.keys(cz).forEach(function(c){Object.keys(cz[c]).forEach(function(pk){
    Object.keys(cz[c][pk]).forEach(function(o){Object.keys(cz[c][pk][o]).forEach(function(zk){
      addLoc(c,zk,cz[c][pk][o][zk]);
    });});
  });});
  return L;
}
// The self-check (walk-forward): each of the last SCOUT_CHECK_GAMES games is scored with
// tables built only from the games before it. Skill = 1 - model loss / blind loss
// (0 = no better than the blind guess, 1 = perfect). typeMix/locMix: the part a batter
// gets from his overall mix alone; the rest comes from the count and the sequence.
function scoutWalkForward(games,howMany,arsenal){
  const rows=[];let tm=0,tb=0,lm=0,lb=0,tx=0,lx=0,lc=0;
  const from=Math.max(1,games.length-(howMany||SCOUT_CHECK_GAMES));
  for(let i=from;i<games.length;i++){
    const T=scoutTables(games.slice(Math.max(0,i-SCOUT_MAX_GAMES),i),arsenal);
    const L=scoutScoreGame(T,games[i],arsenal);
    tm+=L.type;tb+=L.typeBlind;lm+=L.loc;lb+=L.locBlind;tx+=L.typeMix;lx+=L.locMix;lc+=L.locCount;
    rows.push({date:games[i].date,before:T.games,pitches:Math.round(L.n),
      type:L.typeBlind>0?1-L.type/L.typeBlind:null,loc:L.locBlind>0?1-L.loc/L.locBlind:null});
  }
  return {rows:rows,type:tb>0?1-tm/tb:null,loc:lb>0?1-lm/lb:null,
    typeMix:tb>0?1-tx/tb:null,locMix:lb>0?1-lx/lb:null,locCount:lb>0?1-lc/lb:null};
}
// Plain-language habits, for the console and later the reports (descriptive only).
function scoutHabits(T){
  const out=[];
  const tot=function(t){let n=0;Object.keys(t||{}).forEach(function(v){n+=t[v];});return n;};
  const top=function(d){
    let b=null;Object.keys(d).forEach(function(v){if(!b||d[v]>d[b]) b=v;});return b;
  };
  Object.keys(T.type).filter(function(c){return c!=='*';}).forEach(function(c){
    const n=tot(T.type[c]);if(n<SCOUT_MIN_REPEATS) return;
    const d=scoutTypeDist(T,c,null,null),v=top(d);
    if(v&&d[v]>=0.6) out.push({what:(c==='0-0'?'first pitch':c)+': '+v,p:d[v],n:Math.round(n)});
    [scoutHeight,scoutSide].forEach(function(fn){
      const nz=tot(scoutGroup(T.zone[c],fn));if(nz<SCOUT_MIN_REPEATS) return;
      const dl=scoutLocDist(T,c,fn),w=top(dl);
      if(w&&dl[w]>=0.6) out.push({what:(c==='0-0'?'first pitch':c)+': '
        +(fn===scoutSide?'side '+w:w),p:dl[w],n:Math.round(nz)});
    });
  });
  Object.keys(T.next2).forEach(function(k){
    const n=tot(T.next2[k]);if(n<SCOUT_MIN_REPEATS) return;
    const pr=k.split('|'),d=scoutDist(T.next2[k],scoutDist(T.next1[pr[1]],{},0),SCOUT_K),v=top(d);
    if(v&&d[v]>=0.6) out.push({what:'after '+pr[0]+', '+pr[1]+': '+v,p:d[v],n:Math.round(n)});
  });
  ['H','S'].forEach(function(x){
    Object.keys(T['next'+x+'2']).forEach(function(k){
      const n=tot(T['next'+x+'2'][k]);if(n<SCOUT_MIN_REPEATS) return;
      const pr=k.split('|'),d=scoutDist(T['next'+x+'2'][k],T['next'+x+'1'][pr[1]]?
        scoutDist(T['next'+x+'1'][pr[1]],{},0):{},SCOUT_K),v=top(d);
      const nm=function(s){return x==='S'?'side '+s:s;};
      if(v&&d[v]>=0.6) out.push({what:'after '+nm(pr[0])+', '+nm(pr[1])+': '+nm(v),
        p:d[v],n:Math.round(n)});
    });
  });
  return out.sort(function(a,b){return b.p-a.p;}).slice(0,12);
}
// The scouting report for one player's games (any order; games without data are skipped).
// arsenal: the pitch types in his profile (for the blind guess).
function buildScoutingReport(games,arsenal){
  const gs=(games||[]).filter(scoutHasData).slice()
    .sort(function(a,b){return (a.date||0)-(b.date||0);}).slice(-SCOUT_MAX_GAMES);
  const T=scoutTables(gs,arsenal);
  const wf=scoutWalkForward(gs,SCOUT_CHECK_GAMES,arsenal);
  const trust=Math.min(1,T.pitches/SCOUT_TRUST_PITCHES);
  const pt=Math.max(0,wf.type||0),pl=Math.max(0,wf.loc||0),pc=Math.max(0,wf.locCount||0);
  return {v:1,built:Date.now(),games:gs.length,ordered:T.ordered,pitches:Math.round(T.pitches),
    trust:trust,predictability:{type:pt,loc:pl,checked:wf.rows.length,rawType:wf.type,rawLoc:wf.loc,
      fromMixType:wf.typeMix,fromMixLoc:wf.locMix,locByCount:pc},
    // strength = what the batter may use: location by count only (ML part 4, Nov 20)
    strength:{type:trust*pt,loc:trust*pc},habits:scoutHabits(T),
    tables:{type:T.type,zone:T.zone,next1:T.next1,next2:T.next2,
      nextH1:T.nextH1,nextH2:T.nextH2,nextS1:T.nextS1,nextS2:T.nextS2},
    settings:{k:SCOUT_K,recency:SCOUT_RECENCY,trustPitches:SCOUT_TRUST_PITCHES,
      minRepeats:SCOUT_MIN_REPEATS,checkGames:SCOUT_CHECK_GAMES,maxGames:SCOUT_MAX_GAMES}};
}
// Rebuilds this player's report from his games and keeps it on this device (option A).
function updateScoutingReport(){
  try{
    if(typeof currentPlayerId!=='function'||typeof playerGamesFrom!=='function') return null;
    const id=currentPlayerId();if(!id) return null;
    const prof=typeof getProfile==='function'?getProfile():null;
    const r=buildScoutingReport(playerGamesFrom(localStorage.getItem('pitchseq-game-history')),
      prof&&Array.isArray(prof.arsenal)?prof.arsenal:[]);
    r.playerId=id;
    localStorage.setItem('pitchseq-scout-'+id,JSON.stringify(r));
    const pc=function(x){return Math.round(100*x)+'%';};
    console.log('Scouting report: '+r.games+' games · predictability: type '
      +pc(r.predictability.type)+', location '+pc(r.predictability.loc)+' · trust '+pc(r.trust));
    return r;
  }catch(e){console.warn('Scouting report not built:',e);return null;}
}
// ── ML part 5b: what the report screens show (read-only; ml-scouting-design.md §7–8) ──
// Nothing here is used by the game: the batter's strength still comes only from
// buildScoutingReport. These functions only read saved games and the saved report.
const VIEW_COUNTS=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-0','3-1','3-2'];
const VIEW_HITS=['SINGLE','DOUBLE','TRIPLE','HOME RUN'];
const VIEW_MIN_PITCHES=30;   // a tell needs this many pitches (Rafael, Nov 27)
const VIEW_MIN_GAMES=3;      // ... spread over this many games (Rafael, Nov 30)
const VIEW_MIN_EDGE=0.25;    // ... and this much edge over a blind guess (Rafael, Nov 30)
const VIEW_SMOOTH=5;         // readability over time: average of this many games
const VIEW_ENOUGH_TRUST=0.30;// below this trust the screens say "not enough data yet"
// Every pitch of one game as plain events {c,pk,zk,out,n,runs,inn,ab}: from the at-bats in
// order when the game has them (v80+), else from the old count totals (no runs, no inning).
function viewEvents(g){
  const ev=[];
  if(Array.isArray(g.batterAtBats)&&g.batterAtBats.length){
    g.batterAtBats.forEach(function(ab,ai){
      const pe=scoutAtBatEvents(ab);
      (ab.p||[]).forEach(function(q,i){
        const o=Array.isArray(q)?{out:q[3],runs:q[8]}:(q||{});
        const e=pe[i];if(!e||!e.pk) return;
        ev.push({c:e.c,pk:e.pk,zk:e.zk,out:o.out||'',n:1,runs:o.runs||0,inn:ab.inn||null,
          ab:ai,p1:e.p1,p2:e.p2,ordered:true});
      });
    });
    return ev;
  }
  const cz=g.countPitchZoneOutcomes||{};
  Object.keys(cz).forEach(function(c){Object.keys(cz[c]).forEach(function(pk){
    Object.keys(cz[c][pk]).forEach(function(o){Object.keys(cz[c][pk][o]).forEach(function(zk){
      ev.push({c:c,pk:pk,zk:zk,out:o,n:cz[c][pk][o][zk],runs:0,inn:null,ordered:false});
    });});
  });});
  return ev;
}
// Plain totals for a set of matching events: pitches, hits, runs, games, innings, and whether
// more than half of the pitches came from one game ("mostly from one game").
function viewCost(list){
  let n=0,hits=0,runs=0,runGames={},games={},inns={},maxGame=0;const perGame={};
  list.forEach(function(x){
    n+=x.e.n;if(VIEW_HITS.includes(x.e.out)) hits+=x.e.n;
    games[x.gi]=1;perGame[x.gi]=(perGame[x.gi]||0)+x.e.n;
    if(x.e.ordered){runs+=x.e.runs||0;runGames[x.gi]=1;if(x.e.inn) inns[x.gi+'/'+x.e.inn]=1;}
  });
  Object.keys(perGame).forEach(function(k){maxGame=Math.max(maxGame,perGame[k]);});
  return {pitches:Math.round(n),hits:Math.round(hits),runs:runs,games:Object.keys(games).length,
    runGames:Object.keys(runGames).length,innings:Object.keys(inns).length,
    lopsided:n>0&&maxGame/n>0.5};
}
function viewTop(d){let b=null;Object.keys(d||{}).forEach(function(v){if(!b||d[v]>d[b]) b=v;});
  return b;}
// The tells. Overall (all counts): his most-used pitch type, height and side, always shown.
// In each count: the type, height and side the batter reads best, plus the pitch that follows
// the last one, listed only when at least VIEW_MIN_LIFT above his overall share of that same
// value (Rafael, Nov 30), so the list doesn't repeat his overall mix. Ranked by edge over a
// blind guess: (share - blind) / (1 - blind). The screens show the plain share.
const VIEW_MIN_LIFT=0.10;
function viewTells(T,EV,blindType){
  const out=[],overall=[];
  const all=scoutDist(T.type['*'],scoutBlindType(T,T.arsenal),1);
  const allH=scoutLocDist(T,'*',scoutHeight),allS=scoutLocDist(T,'*',scoutSide);
  const add=function(list,kind,key,d,v,blind,base,match,extra){
    if(!v) return;
    const share=d[v],edge=(share-blind)/(1-blind),lift=base?share-(base[v]||0):null;
    const cost=viewCost(EV.filter(match));
    if(base&&(cost.pitches<VIEW_MIN_PITCHES||cost.games<VIEW_MIN_GAMES||edge<VIEW_MIN_EDGE
      ||lift<VIEW_MIN_LIFT)) return;
    list.push(Object.assign({kind:kind,key:key,value:v,share:share,edge:edge,lift:lift,
      counts:!cost.lopsided,cost:cost},extra||{}));
  };
  const vt0=viewTop(all),vh0=viewTop(allH),vs0=viewTop(allS);
  add(overall,'type','*',all,vt0,blindType,null,function(x){return x.e.pk===vt0;});
  add(overall,'height','*',allH,vh0,1/3,null,function(x){return scoutHeight(x.e.zk)===vh0;});
  add(overall,'side','*',allS,vs0,1/3,null,function(x){return scoutSide(x.e.zk)===vs0;},
    {map:scoutLocDist(T,'*',null)});
  VIEW_COUNTS.forEach(function(c){
    const inC=function(x){return x.e.c===c;};
    const dt=scoutTypeDist(T,c,null,null),vt=viewTop(dt);
    add(out,'type',c,dt,vt,blindType,all,function(x){return inC(x)&&x.e.pk===vt;});
    const dh=scoutLocDist(T,c,scoutHeight),vh=viewTop(dh);
    add(out,'height',c,dh,vh,1/3,allH,function(x){return inC(x)&&scoutHeight(x.e.zk)===vh;});
    const ds=scoutLocDist(T,c,scoutSide),vs=viewTop(ds);
    add(out,'side',c,ds,vs,1/3,allS,function(x){return inC(x)&&scoutSide(x.e.zk)===vs;},
      {map:scoutLocDist(T,c,null)});
  });
  Object.keys(T.next1).forEach(function(p1){
    const d=scoutDist(T.next1[p1],all,SCOUT_K),v=viewTop(d);
    add(out,'sequence',p1,d,v,blindType,all,
      function(x){return x.e.ordered&&x.e.p1===p1&&x.e.pk===v;});
  });
  // A lopsided tell ("mostly from one game") is shown but not ranked (Rafael, Nov 30).
  out.sort(function(a,b){return (b.counts-a.counts)||(b.edge-a.edge);});
  return {overall:overall,tells:out};
}
// Heat maps: for every count (and '*' = all counts) and pitch type (and '*' = all types),
// per zone: pitches, hits (all games) and runs (games with at-bat detail only).
function viewMaps(EV){
  const M={};let runGames={};
  EV.forEach(function(x){
    const e=x.e;if(!e.zk) return;
    [e.c,'*'].forEach(function(c){[e.pk,'*'].forEach(function(pk){
      const z=((M[c]=M[c]||{})[pk]=M[c][pk]||{})[e.zk]=M[c][pk][e.zk]||{n:0,hits:0,runs:0};
      z.n+=e.n;if(VIEW_HITS.includes(e.out)) z.hits+=e.n;if(e.ordered) z.runs+=e.runs||0;
    });});
    if(e.ordered) runGames[x.gi]=1;
  });
  return {maps:M,runGames:Object.keys(runGames).length};
}
// Readability over time: the self-check for every game, then the average of the last
// VIEW_SMOOTH games weighted by pitches (a short game counts less). Starts at game 5.
function viewOverTime(gs,arsenal){
  const rows=scoutWalkForward(gs,gs.length,arsenal).rows;
  const pts=rows.map(function(r,i){
    if(i+1<VIEW_SMOOTH) return Object.assign({},r,{typeAvg:null,locAvg:null});
    const w=rows.slice(i+1-VIEW_SMOOTH,i+1);
    const avg=function(k){let s=0,n=0;w.forEach(function(x){
      if(x[k]!==null&&x.pitches>0){s+=x[k]*x.pitches;n+=x.pitches;}});return n?s/n:null;};
    return Object.assign({},r,{typeAvg:avg('type'),locAvg:avg('loc')});
  });
  return pts;
}
// Speed straight from his games (statistics, not ML): average and count per pitch type.
function viewSpeeds(gs){
  const s={};
  gs.forEach(function(g){Object.keys(g.veloByPitchType||{}).forEach(function(pk){
    (g.veloByPitchType[pk]||[]).forEach(function(v){if(v>0){
      const t=s[pk]||(s[pk]={sum:0,n:0});t.sum+=v;t.n++;}});
  });});
  const out={};Object.keys(s).forEach(function(pk){out[pk]={avg:s[pk].sum/s[pk].n,n:s[pk].n};});
  return out;
}
// Everything the CAREER "WHAT THE BATTER HAS LEARNED" screens show, for one player.
// games: this player's saved games; report: his saved scouting report; arsenal: his pitches.
function scoutReportView(games,report,arsenal){
  const gs=(games||[]).filter(scoutHasData).slice()
    .sort(function(a,b){return (a.date||0)-(b.date||0);}).slice(-SCOUT_MAX_GAMES);
  const R=report||buildScoutingReport(gs,arsenal);
  const T=Object.assign({arsenal:arsenal||[]},R.tables||scoutTables(gs,arsenal));
  const EV=[];gs.forEach(function(g,gi){viewEvents(g).forEach(function(e){
    EV.push({e:e,gi:gi});});});
  const blindType=1/Object.keys(scoutBlindType(T,arsenal)).length;
  const m=viewMaps(EV),tl=viewTells(T,EV,blindType);
  return {games:gs.length,ordered:gs.filter(function(g){
      return Array.isArray(g.batterAtBats)&&g.batterAtBats.length;}).length,
    enough:(R.trust||0)>=VIEW_ENOUGH_TRUST,trust:R.trust||0,
    predictability:R.predictability||{},strength:R.strength||{},
    overall:tl.overall,tells:tl.tells,maps:m.maps,runGames:m.runGames,
    overTime:viewOverTime(gs,arsenal),speeds:viewSpeeds(gs)};
}
// ── Trends & evolution (BUNDLES): last N games vs the N before (Rafael, Nov 25–27) ──
// The four variety parts follow calcPatternScore in sim.js (BUNDLES), unchanged.
const TREND_SWING_START={ // 80% swings from Maxwell's games of 3+ innings (step 0, Nov 27)
  3:{count:9,zone:6,seq:2,speed:2,damage:0.40},
  5:{count:6,zone:3,seq:2,speed:1,damage:0.35},
  10:{count:6,zone:6,seq:3,speed:2,damage:0.52}};
const TREND_SWING_FLOOR={count:3,zone:3,seq:1,speed:1,damage:0.1};
function trendCountPart(gs){
  const agg={};gs.forEach(function(g){Object.keys(g.countTendencies||{}).forEach(function(c){
    agg[c]=agg[c]||{};Object.keys(g.countTendencies[c]).forEach(function(pk){
      agg[c][pk]=(agg[c][pk]||0)+g.countTendencies[c][pk];});});});
  let s=25;const tops={};
  ['0-0','0-2','1-0','3-2'].forEach(function(c){
    const d=agg[c]||{},vals=Object.keys(d).map(function(k){return d[k];});
    const tot=vals.reduce(function(a,b){return a+b;},0)||1,pk=viewTop(d);
    const p=Math.round(Math.max.apply(null,vals.concat([0]))/tot*100);
    tops[c]={pk:pk,pct:p};
    if(p>=70) s-=6; else if(p>=55) s-=3;
  });
  return {score:Math.max(0,s),tops:tops};
}
function trendZonePart(gs){
  const zm={};gs.forEach(function(g){Object.keys(g.zoneMap||{}).forEach(function(z){
    zm[z]=(zm[z]||0)+g.zoneMap[z];});});
  const tot=Object.keys(zm).reduce(function(s,z){return s+zm[z];},0)||1;
  const used=['TL','TM','TR','ML','MM','MR','BL','BM','BR'].filter(function(z){
    return (zm[z]||0)/tot>0.05;}).length;
  return {score:Math.min(25,Math.round(used/9*25)),used:used};
}
function trendSeqPart(gs){
  const sq={};gs.forEach(function(g){Object.keys(g.sequences||{}).forEach(function(k){
    sq[k]=(sq[k]||0)+g.sequences[k];});});
  const vals=Object.keys(sq).map(function(k){return sq[k];});
  const tot=vals.reduce(function(a,b){return a+b;},0)||1,top=viewTop(sq);
  const share=(sq[top]||0)/tot;
  return {score:Math.min(25,Math.round(Math.round((1-share)*100)/100*25)),top:top,share:share};
}
function trendSpeedPart(gs){
  const v=[];gs.forEach(function(g){(g.velocities||[]).forEach(function(x){if(x>0) v.push(x);});});
  if(v.length<2) return {score:0,sd:0};
  const m=v.reduce(function(a,b){return a+b;},0)/v.length;
  const sd=Math.sqrt(v.reduce(function(s,x){return s+(x-m)*(x-m);},0)/v.length);
  return {score:Math.min(25,Math.round(Math.min(100,Math.round(sd/m*500))/100*25)),sd:sd};
}
function trendDamage(gs){
  let inn=0,d=0;gs.forEach(function(g){inn+=g.innings||0;d+=(g.hits||0)+(g.runsAllowed||0);});
  return inn>0?d/inn:null;
}
function trendAnticipation(gs){
  let s=0,n=0;gs.forEach(function(g){(g.batterAtBats||[]).forEach(function(ab){
    (ab.p||[]).forEach(function(q){const A=Array.isArray(q)?q[4]:q&&q.A;
      if(typeof A==='number'){s+=A;n++;}});});});
  return n?s/n:null;
}
function trendWindow(gs){
  return {count:trendCountPart(gs),zone:trendZonePart(gs),seq:trendSeqPart(gs),
    speed:trendSpeedPart(gs),damage:trendDamage(gs),antic:trendAnticipation(gs)};
}
// 80% of the back-to-back swings in this player's own games, once he has 4x the window.
function trendSwings(gs,N){
  if(gs.length<4*N) return {own:false,s:TREND_SWING_START[N]};
  const d={count:[],zone:[],seq:[],speed:[],damage:[]};
  for(let e=2*N;e<=gs.length;e++){
    const a=trendWindow(gs.slice(e-2*N,e-N)),b=trendWindow(gs.slice(e-N,e));
    ['count','zone','seq','speed'].forEach(function(k){
      d[k].push(Math.abs(b[k].score-a[k].score));});
    if(a.damage!==null&&b.damage!==null) d.damage.push(Math.abs(b.damage-a.damage));
  }
  const q=function(x){x.sort(function(a,b){return a-b;});
    return x.length?x[Math.min(x.length-1,Math.floor(0.8*x.length))]:null;};
  // never below one scoring step, so identical windows don't make every change "unusual"
  const s={};Object.keys(d).forEach(function(k){s[k]=Math.max(TREND_SWING_FLOOR[k],q(d[k])||0);});
  return {own:true,s:s};
}
// Helped / hurt / no clear effect (Rafael, Nov 27): the variety change must be bigger than
// its 80% swing AND hits + runs per inning must have moved beyond its own 80% swing.
function trendsView(games,N){
  const gs=(games||[]).slice().sort(function(a,b){return (a.date||0)-(b.date||0);});
  if(gs.length<2*N) return {enough:false,games:gs.length,need:2*N,N:N};
  const before=trendWindow(gs.slice(-2*N,-N)),now=trendWindow(gs.slice(-N));
  const sw=trendSwings(gs,N),S=sw.s;
  const dmg=before.damage!==null&&now.damage!==null?now.damage-before.damage:null;
  const dmgUnusual=dmg!==null&&S.damage!==null&&Math.abs(dmg)>S.damage;
  const parts=['count','zone','seq','speed'].map(function(k){
    const ch=now[k].score-before[k].score,lim=S[k]||0,unusual=Math.abs(ch)>lim;
    const verdict=unusual&&dmgUnusual?(dmg<0?'helped':'hurt'):'none';
    return {k:k,before:before[k],now:now[k],change:ch,limit:lim,unusual:unusual,
      verdict:verdict,beyond:lim>0?Math.abs(ch)/lim:(ch?Infinity:0)};
  });
  const pick=function(v){return parts.filter(function(p){return p.verdict===v;})
    .sort(function(a,b){return b.beyond-a.beyond;})[0]||null;};
  return {enough:true,N:N,games:gs.length,ownSwings:sw.own,swings:S,before:before,now:now,
    damageChange:dmg,damageUnusual:dmgUnusual,parts:parts,best:pick('helped'),worst:pick('hurt')};
}
// ── Pitcher card (pitcher-card-design.md, Dec 7): one value per subject for one game ──
// Read-only; used by the card and by tools/card-reference.html. Each returns
// {v: value, n: how much data it rests on} or null when the game can't be scored.
const CARD_OUTS=['STRIKEOUT','GROUND OUT','POP FLY'];
const CARD_HITS=['SINGLE','DOUBLE','TRIPLE','HOME RUN'];
// Results: hits + runs per inning (lower is better).
function cardResults(g){
  const inn=g&&g.innings||0;if(!(inn>0)) return null;
  return {v:((g.hits||0)+(g.runsAllowed||0))/inn,n:inn};
}
// Finishing: pitches thrown with 2 strikes that ended the at-bat: share that were outs
// (strikeout, ground out, pop fly) rather than hits or walks (higher is better).
function cardFinishing(g){
  let good=0,bad=0;
  viewEvents(g).forEach(function(e){
    if(String(e.c||'').split('-')[1]!=='2') return;
    if(CARD_OUTS.indexOf(e.out)>=0) good+=e.n;
    else if(CARD_HITS.indexOf(e.out)>=0||e.out==='WALK') bad+=e.n;
  });
  return good+bad>0?{v:good/(good+bad),n:good+bad}:null;
}
// Mixing: the Trends variety score for this one game, out of 100 (higher is better).
function cardMixing(g){
  const w=[g];
  const s=trendCountPart(w).score+trendZonePart(w).score+trendSeqPart(w).score
    +trendSpeedPart(w).score;
  return {v:s,n:Object.keys(g.zoneMap||{}).reduce(function(a,z){return a+g.zoneMap[z];},0)};
}
// Hard to read: how well the scouting report built from the games before it would have
// guessed this game (type and location skill, averaged; lower is better). Needs 2+ games.
function cardReadable(g,prior,arsenal){
  const gs=(prior||[]).filter(scoutHasData).slice(-SCOUT_MAX_GAMES);
  if(gs.length<2||!scoutHasData(g)) return null;
  const T=scoutTables(gs,arsenal),L=scoutScoreGame(T,g,arsenal);
  const t=L.typeBlind>0?1-L.type/L.typeBlind:null,l=L.locBlind>0?1-L.loc/L.locBlind:null;
  if(t===null&&l===null) return null;
  return {v:t===null?l:(l===null?t:(t+l)/2),n:Math.round(L.n)};
}
