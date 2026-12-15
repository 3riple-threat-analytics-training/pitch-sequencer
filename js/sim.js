let simMode=false;
let batterType='RANDOM';
let batterLevel='rec12';
let gameSituation='NEUTRAL';
let umpireQuality='GOOD';
let secretBatterType='';
let lastPitchSpeed=0;
let ballCount=0;
let strikeCount=0;
let outCount=0;
let inningNumber=1;
let simLog=[];
let pitchesInAtBat=0;
let totalPitchCount=0;
let fatigueWarningShown=false;
let totalStrikeouts=0;
let totalWalks=0;
let totalHits=0;
let pulledPitchers=[];
let batterRevealed=false;

let simHalfTop=true;
let simInningBreak=false;
let inningStrikePitches=0; // consecutive strike-result pitches this inning
let simInningLogPending=false;
let simClearTimer=null;
let pitchCount='0-0';
let atBatOver=false;
// Baserunner state — true means runner on that base
let runners={first:false, second:false, third:false};
let totalScore=0;
let teamScore=0;
let isHomeTeam=(localStorage.getItem('pitchseq-next-home-away')||'home')==='home';
let inningRunsAllowed=0;
let inningHits=0;
let scoreboardData=[]; // array of {inning, hits, score} per completed inning
let gameSeq=[]; // accumulates all pitches this game across all batters
let pendingRunnerUpdate=null; // suggested runner state after a hit
let lastSimDiamondBadgeText=null; // terminal outcome when opening modal without pendingRunnerUpdate

const WEAK_CONTACT_TABLE=[
  {outcome:'FOUL (STRAIGHT BACK)',weight:14},
  {outcome:'FOUL (PULLED)',weight:14},
  {outcome:'FOUL (LATE)',weight:12},
  {outcome:'GROUND OUT',weight:30},
  {outcome:'POP FLY',weight:20},
  {outcome:'SINGLE',weight:10}
];
const STRONG_CONTACT_TABLE=[
  {outcome:'FOUL (STRAIGHT BACK)',weight:9},
  {outcome:'FOUL (PULLED)',weight:9},
  {outcome:'FOUL (LATE)',weight:7},
  {outcome:'GROUND OUT',weight:20},
  {outcome:'SINGLE',weight:30},
  {outcome:'DOUBLE',weight:15},
  {outcome:'TRIPLE',weight:7},
  {outcome:'HOME RUN',weight:3}
];

function setBatterType(v){
  batterType=v||'GENERIC';
  saveSimState();
}
function onBatterTypeChange(v){setBatterType(v);}
function setBatterLevel(v){
  batterLevel=v||'rec12';
  saveSimState();
}
function onBatterLevelChange(v){setBatterLevel(v);}
function setGameSituation(s){
  const normalized=String(s||'NEUTRAL').trim().toUpperCase();
  gameSituation=SITUATION_MODIFIERS[normalized]?normalized:'NEUTRAL';
  ['NEUTRAL','AHEAD','BEHIND'].forEach(key=>{
    const btn=document.getElementById('sit'+key);
    if(btn) btn.classList.toggle('active',key===gameSituation);
  });
  saveSimState();
}

function getSituationModifier(){
  return SITUATION_MODIFIERS[gameSituation]||SITUATION_MODIFIERS['NEUTRAL'];
}

function setUmpireQuality(q){
  const normalized=String(q||'GOOD').trim().toUpperCase();
  umpireQuality=UMPIRE_SETTINGS[normalized]?normalized:'GOOD';
  ['GOOD','BAD','HOMER'].forEach(key=>{
    const btn=document.getElementById('ump'+key);
    if(btn) btn.classList.toggle('active',key===umpireQuality);
  });
  saveSimState();
}

function getUmpireSetting(){
  return UMPIRE_SETTINGS[umpireQuality]||UMPIRE_SETTINGS['GOOD'];
}

// ── Fatigue System ──
function getTotalPitchCount(){ return totalPitchCount; }

function getFatigueLevelCurrent(){
  return getFatigueLevel(totalPitchCount);
}

function getFatigueVelocityCap(){
  const profile=getProfile();
  const maxVel=profile&&profile.maxVelocity?
    profile.maxVelocity:
    (AGE_GROUP_MAX_VELOCITY[profile&&profile.ageGroup?profile.ageGroup:'hs']||80);
  const fatigue=getFatigueLevelCurrent();
  return Math.round(maxVel*fatigue.velCapPct);
}

function applyFatigueToVelocity(){
  if(!simMode) return;
  const cap=getFatigueVelocityCap();
  const slider=document.getElementById('spd');
  const sval=document.getElementById('sval');
  const rangeLabel=document.getElementById('velrangelabel');
  if(!slider) return;

  const currentPitch=typeof pitch!=='undefined'?pitch:'4FB';
  const range=typeof getPitchVelocityRange==='function'?
    getPitchVelocityRange(currentPitch):{min:45,max:100,auto:85};

  const cappedMax=Math.min(range.max,cap);
  const cappedMin=range.min;

  // Update slider bounds
  slider.min=cappedMin;
  slider.max=cappedMax;

  // Force slider value down if above cap
  const currentVal=parseInt(slider.value,10);
  if(currentVal>cappedMax){
    slider.value=cappedMax;
    if(sval) sval.textContent=cappedMax+' mph';
    if(typeof handleSpeedInput==='function') handleSpeedInput(cappedMax);
  } else {
    // Re-set value to force visual refresh
    slider.value=currentVal;
  }

  // Update range label
  const fatigue=getFatigueLevelCurrent();
  if(rangeLabel){
    if(fatigue.label!=='FRESH'){
      rangeLabel.textContent=cappedMin+'-'+cappedMax+' mph · FATIGUE CAP';
      rangeLabel.style.color='#f87171';
    } else {
      rangeLabel.textContent=cappedMin+'-'+cappedMax+' mph';
      rangeLabel.style.color='var(--text-muted)';
    }
  }
}

function incrementPitchCount(){
  if(!simMode) return;
  totalPitchCount++;
  updateFatigueUI();
  applyFatigueToVelocity();

  // Check for fatigue threshold warnings
  const fatigue=getFatigueLevelCurrent();
  if(totalPitchCount===51&&!fatigueWarningShown){
    fatigueWarningShown=true;
    showFatigueToast('MILD FATIGUE — velocity begins to drop');
  } else if(totalPitchCount===76){
    showFatigueToast('MODERATE FATIGUE — consider pitch count');
  } else if(totalPitchCount===91){
    showFatigueToast('PITCHER IS TIRED — consider a change');
    setTimeout(()=>showPitchingChangeModal(),1500);
  } else if(totalPitchCount===106){
    showFatigueToast('PITCHER IS GASSED — strongly consider a change');
    setTimeout(()=>showPitchingChangeModal(),1500);
  }
}

function showFatigueToast(msg){
  const existing=document.getElementById('fatigue-toast');
  if(existing) existing.remove();
  const toast=document.createElement('div');
  toast.id='fatigue-toast';
  toast.style.cssText='position:fixed;top:70px;left:50%;transform:translateX(-50%);'
    +'background:#1a0a0a;border:1.5px solid #f87171;color:#f87171;'
    +'padding:10px 24px;border-radius:8px;font-family:DM Mono,monospace;'
    +'font-size:11px;font-weight:600;letter-spacing:1px;z-index:9999;'
    +'pointer-events:none;box-shadow:0 2px 16px rgba(0,0,0,0.5);';
  toast.textContent=msg;
  document.body.appendChild(toast);
  setTimeout(()=>{if(toast.parentNode) toast.remove();},3000);
}

function updateFatigueUI(){
  const countEl=document.getElementById('fatigue-pitch-count');
  const labelEl=document.getElementById('fatigue-level-label');
  const barEl=document.getElementById('fatigue-bar');
  const fatigue=getFatigueLevelCurrent();

  if(countEl) countEl.textContent=totalPitchCount;
  if(labelEl){
    labelEl.textContent=fatigue.label;
    labelEl.style.color=fatigue.color;
  }
  if(barEl){
    // Bar fills from 0 to 106+ pitches
    const pct=Math.min(100,(totalPitchCount/106)*100);
    barEl.style.width=pct+'%';
    barEl.style.background=fatigue.color;
  }
}

function showPitchingChangeModal(){
  const modal=document.getElementById('pitchingchangemodal');
  if(!modal) return;
  const fatigue=getFatigueLevelCurrent();
  const profile=getProfile();
  const pitcherName=profile?profile.name:'Pitcher';

  document.getElementById('pc-pitcher-name').textContent=pitcherName;
  document.getElementById('pc-pitch-count').textContent=totalPitchCount;
  document.getElementById('pc-fatigue-level').textContent=fatigue.label;
  document.getElementById('pc-fatigue-level').style.color=fatigue.color;

  // Update modal stats box to show full outing summary
  const statsBox=document.getElementById('pc-stats-box');
  if(statsBox){
    statsBox.innerHTML=
      '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;text-align:center;">'
      +'<div><div id="pc-strikeouts" style="font-size:18px;font-weight:700;color:var(--text-primary);">'+totalStrikeouts+'</div>'
      +'<div style="font-size:7px;color:var(--text-muted);letter-spacing:1px;">K</div></div>'
      +'<div><div id="pc-walks" style="font-size:18px;font-weight:700;color:var(--text-primary);">'+totalWalks+'</div>'
      +'<div style="font-size:7px;color:var(--text-muted);letter-spacing:1px;">BB</div></div>'
      +'<div><div id="pc-hits" style="font-size:18px;font-weight:700;color:var(--text-primary);">'+totalHits+'</div>'
      +'<div style="font-size:7px;color:var(--text-muted);letter-spacing:1px;">H</div></div>'
      +'</div>';
  }

  modal.style.display='flex';
}

function closePitchingChangeModal(){
  const modal=document.getElementById('pitchingchangemodal');
  if(modal) modal.style.display='none';
}

function confirmPitchingChange(){
  closePitchingChangeModal();

  // Track pulled pitcher so they cannot pitch again
  const profile=getProfile();
  const activeId=typeof getActivePitcherId==='function'?getActivePitcherId():null;
  if(activeId&&!pulledPitchers.includes(activeId)){
    pulledPitchers.push(activeId);
  }

  // Save this pitcher's outing stats before reset
  const outingStats={
    pitcherId:activeId,
    name:profile?profile.name:'Pitcher',
    pitches:totalPitchCount,
    strikeouts:totalStrikeouts,
    walks:totalWalks,
    hits:totalHits,
    fatigue:getFatigueLevelCurrent().label
  };

  // Reset stats for new pitcher
  totalPitchCount=0;
  totalStrikeouts=0;
  totalWalks=0;
  totalHits=0;
  fatigueWarningShown=false;
  updateFatigueUI();
  applyFatigueToVelocity();

  const mode=typeof getAppMode==='function'?getAppMode():null;
  if(mode==='team'){
    openSettingsModal();
    setTimeout(()=>{
      renderRosterList();
    },200);
  } else {
    // Individual mode — show outing summary then end game
    const summary='OUTING SUMMARY\n\n'
      +'Pitcher: '+outingStats.name+'\n'
      +'Total Pitches: '+outingStats.pitches+'\n'
      +'Strikeouts: '+outingStats.strikeouts+'\n'
      +'Walks: '+outingStats.walks+'\n'
      +'Hits Allowed: '+outingStats.hits+'\n'
      +'Final Fatigue: '+outingStats.fatigue+'\n\n'
      +'Game over — great outing!';
    alert(summary);
    endGame();
  }
}

function saveGameHistory(){
  try{
    const profile=typeof getProfile==='function'?getProfile():null;
    const pitches=(typeof gameSeq!=='undefined'&&gameSeq.length)?gameSeq:
      (typeof seq!=='undefined'?seq:[]);
    if(!pitches.length) return; // no pitches thrown — skip
    // Build pitch mix
    const pitchMix={};
    const zoneMap={};
    const firstPitches={};
    const sequences={};
    const outcomes={};
    const countTendencies={};
    const countOutcomes={};
    const countSequences={}; // count→pitch→outcome→nextPitch
    const countPitchZoneOutcomes={}; // count→pitch→outcome→zone
    const firstPitchLocations={}; // 'pk→zk': count
    const firstPitchOutcomes={}; // 'pk→zk': {strikes,total}
    const vsBatterType={};
    const vsLHB={pitchMix:{},zoneMap:{},outcomes:{}};
    const vsRHB={pitchMix:{},zoneMap:{},outcomes:{}};
    const tunnelPairs={};   // 'prevPk→pk': count
    const tunnelOutcomes={}; // 'prevPk→pk': {outcome: count}
    const tunnelZones={};   // 'prevPk→pk': {zone: count}
    const tunnelQualities=[]; // length scores for average quality
    const contactByInning={};  // inning→{hits,fouls,total}
    const tunnelsByInning={};  // inning→count
    const tunnelsByInningDetail={}; // inning→{pairs:{key:count}, zones:{key:count}}
    pitches.forEach(function(p,i){
      const pk=p.pk||'';
      const zk=p.zk||'';
      const outcome=p.outcome||'';
      const count=p.count||'0-0';
      // Tunnel analysis
      const td=p.tunnelData;
      if(td&&td.detected&&td.prevPk){
        const tKey=td.prevPk+'→'+pk;
        tunnelPairs[tKey]=(tunnelPairs[tKey]||0)+1;
        if(!tunnelOutcomes[tKey]) tunnelOutcomes[tKey]={};
        tunnelOutcomes[tKey][outcome]=(tunnelOutcomes[tKey][outcome]||0)+1;
        if(zk){
          if(!tunnelZones[tKey]) tunnelZones[tKey]={};
          tunnelZones[tKey][zk]=(tunnelZones[tKey][zk]||0)+1;
        }
        tunnelQualities.push(td.tunnelQ||td.length||0); // C6: shared path with its tunnel
      }
      // Contact and tunnel by inning
      const inn=p.inning||1;
      if(!contactByInning[inn]) contactByInning[inn]={hits:0,fouls:0,weakContact:0,total:0};
      contactByInning[inn].total++;
      const isHit=outcome==='SINGLE'||outcome==='DOUBLE'||outcome==='TRIPLE'||outcome==='HOME RUN';
      const isFoul=outcome.startsWith('FOUL')||outcome==='CHECK SWING (BALL)';
      const isWeakContact=outcome==='GROUND OUT'||outcome==='POP FLY';
      if(isHit) contactByInning[inn].hits++;
      if(isFoul) contactByInning[inn].fouls++;
      if(isWeakContact) contactByInning[inn].weakContact++;
      // Tunnel by inning
      if(p.tunnelData&&p.tunnelData.detected){
        tunnelsByInning[inn]=(tunnelsByInning[inn]||0)+1;
        // Detailed tunnel data by inning
        if(!tunnelsByInningDetail[inn]) tunnelsByInningDetail[inn]={pairs:{},zones:{}};
        const tKey2=p.tunnelData.prevPk+'→'+pk;
        tunnelsByInningDetail[inn].pairs[tKey2]=(tunnelsByInningDetail[inn].pairs[tKey2]||0)+1;
        if(zk) tunnelsByInningDetail[inn].zones[zk]=(tunnelsByInningDetail[inn].zones[zk]||0)+1;
      }
      const bh=p.batterHand||'RHB';
      const bt=p.batterType||'GENERIC';
      // Pitch mix
      pitchMix[pk]=(pitchMix[pk]||0)+1;
      // Zone map
      if(zk) zoneMap[zk]=(zoneMap[zk]||0)+1;
      // First pitch of each at-bat (count===0-0)
      if(count==='0-0'){
        firstPitches[pk]=(firstPitches[pk]||0)+1;
        if(zk){
          const fpKey=pk+'→'+zk;
          firstPitchLocations[fpKey]=(firstPitchLocations[fpKey]||0)+1;
          if(!firstPitchOutcomes[fpKey]) firstPitchOutcomes[fpKey]={strikes:0,total:0};
          firstPitchOutcomes[fpKey].total++;
          const fpStrike=['STRIKE','CALLED STRIKE','SWING & MISS','FOUL',
            'FOUL (STRAIGHT BACK)','FOUL (PULLED)','FOUL (LATE)',
            'CHECK SWING (STRIKE)'].includes(outcome);
          if(fpStrike) firstPitchOutcomes[fpKey].strikes++;
        }
      }
      // Sequences — what follows what
      if(i>0){
        const prev=pitches[i-1].pk||'';
        const key=prev+'->'+pk;
        sequences[key]=(sequences[key]||0)+1;
      }
      // Outcomes by pitch
      if(!outcomes[pk]) outcomes[pk]={};
      outcomes[pk][outcome]=(outcomes[pk][outcome]||0)+1;
      // Count tendencies
      if(!countTendencies[count]) countTendencies[count]={};
      countTendencies[count][pk]=(countTendencies[count][pk]||0)+1;
      // By batter type
      if(!vsBatterType[bt]) vsBatterType[bt]={pitchMix:{},outcomes:{}};
      vsBatterType[bt].pitchMix[pk]=(vsBatterType[bt].pitchMix[pk]||0)+1;
      if(!vsBatterType[bt].outcomes[outcome]) vsBatterType[bt].outcomes[outcome]=0;
      vsBatterType[bt].outcomes[outcome]++;
      // Count outcomes — track outcomes per count for trend analysis
      if(!countOutcomes[count]) countOutcomes[count]={};
      countOutcomes[count][outcome]=(countOutcomes[count][outcome]||0)+1;
      // count+pitch+outcome+zone for decision tree heat maps
      if(zk){
        if(!countPitchZoneOutcomes[count]) countPitchZoneOutcomes[count]={};
        if(!countPitchZoneOutcomes[count][pk]) countPitchZoneOutcomes[count][pk]={};
        if(!countPitchZoneOutcomes[count][pk][outcome]) countPitchZoneOutcomes[count][pk][outcome]={};
        countPitchZoneOutcomes[count][pk][outcome][zk]=
          (countPitchZoneOutcomes[count][pk][outcome][zk]||0)+1;
      }
      // Count sequences — for decision tree: what pitch follows each outcome
      if(i>0){
        const prev=pitches[i-1];
        const prevCount=prev.count||'0-0';
        const prevPk=prev.pk||'';
        const prevOutcome=prev.outcome||'';
        if(prevPk&&prevOutcome){
          if(!countSequences[prevCount]) countSequences[prevCount]={};
          if(!countSequences[prevCount][prevPk]) countSequences[prevCount][prevPk]={};
          if(!countSequences[prevCount][prevPk][prevOutcome]) countSequences[prevCount][prevPk][prevOutcome]={};
          countSequences[prevCount][prevPk][prevOutcome][pk]=
            (countSequences[prevCount][prevPk][prevOutcome][pk]||0)+1;
        }
      }
      // By batter handedness
      const side=bh==='RHB'?vsRHB:vsLHB;
      side.pitchMix[pk]=(side.pitchMix[pk]||0)+1;
      if(zk) side.zoneMap[zk]=(side.zoneMap[zk]||0)+1;
      if(!side.outcomes[outcome]) side.outcomes[outcome]=0;
      side.outcomes[outcome]++;
    });
    const game={
      date:Date.now(),
      pitcher:profile?profile.name:'Pitcher',playerId:currentPlayerId(), // ML part 1
      ageGroup:profile?profile.ageGroup:'hsvar',
      homeAway:typeof isHomeTeam!=='undefined'?(isHomeTeam?'HOME':'AWAY'):'HOME',
      innings:typeof scoreboardData!=='undefined'&&scoreboardData.length?
        scoreboardData.length:Math.max(1,(inningNumber||1)-1),
      pitchCount:typeof totalPitchCount!=='undefined'?totalPitchCount:pitches.length,
      strikeouts:pitches.filter(function(p){
        return p.outcome==='STRIKEOUT';}).length||
        (typeof totalStrikeouts!=='undefined'?totalStrikeouts:0),
      walks:typeof totalWalks!=='undefined'?totalWalks:0,
      hits:pitches.filter(function(p){
        return p.outcome==='SINGLE'||p.outcome==='DOUBLE'||
          p.outcome==='TRIPLE'||p.outcome==='HOME RUN';}).length||
        (typeof totalHits!=='undefined'?totalHits:0),
      runsAllowed:typeof totalScore!=='undefined'?totalScore:0,
      teamScore:typeof teamScore!=='undefined'?teamScore:0,
      // Raw velocity sequence for ML velocity profiling
      velocities:pitches.map(function(p){return p.spd||0;}),
      // Velocity by pitch type for differential analysis
      veloByPitchType:(function(){
        const vbt={};
        pitches.forEach(function(p){
          const pk=p.pk||'';
          const spd=p.spd||0;
          if(!vbt[pk]) vbt[pk]=[];
          vbt[pk].push(spd);
        });
        return vbt;
      })(),
      pitchMix,zoneMap,firstPitches,sequences,
      outcomes,countTendencies,countOutcomes,countSequences,countPitchZoneOutcomes,
      firstPitchLocations,firstPitchOutcomes,
      tunnelPairs,tunnelOutcomes,tunnelZones,tunnelsByInning,tunnelsByInningDetail,
      avgTunnelQuality:tunnelQualities.length?
        Math.round(tunnelQualities.reduce(function(a,b){return a+b;},0)/tunnelQualities.length*100):0,
      totalTunnels:tunnelQualities.length,...tunnelCountsC6(pitches), // C6
      contactByInning,
      vsBatterType,vsLHB,vsRHB,...batterAtBatsForGame(pitches) // A6 part 5
    };
    // Load existing history
    const raw=localStorage.getItem('pitchseq-game-history');
    const history=raw?JSON.parse(raw):[];
    try{ // Pitcher card step 3: the card's data goes into this one save (design section 9)
      if(typeof cardForGame==='function'){
        const ars=profile&&Array.isArray(profile.arsenal)?profile.arsenal:[];
        const mine=typeof playerGamesFrom==='function'?playerGamesFrom(raw):history; // step 4
        const c=cardForGame(mine.concat([game]),profile&&profile.ageGroup||'rec12',ars);
        if(c){const a=window._cardStop; // step 4: the short-game answer
          c.stop=a==='had'||a==='test'||a==='skip'?a:null;c.test=a==='test';
          game.card=c.test?{v:1,stop:'test',test:true}:c;} // a test game gets no grades
      }
    }catch(e){console.warn('Pitcher card data not saved:',e);}
    history.push(game);
    localStorage.setItem('pitchseq-game-history',JSON.stringify(history));
    if(typeof updateScoutingReport==='function') updateScoutingReport(); // ML part 3
    if(typeof fbSaveGameHistory==='function'&&typeof fbCurrentUser==='function'&&fbCurrentUser()){
      saveGameToFirestore(game); // ML part 1b
    }
  }catch(e){console.error('saveGameHistory error:',e);}
}
function endGame(){
  // Pitcher card step 4: a short game that's going well asks "Why did you stop?" first
  if(typeof cardAskWhyStop==='function'&&cardAskWhyStop(endGame)) return;
  // Save game history BEFORE resetting data
  saveGameHistory();
  window._cardStop=undefined; // step 4: the answer was used by this save
  // Ensure tutorial flag is cleared so away opener can fire
  if(typeof window.tutorialActive!=='undefined') window.tutorialActive=false;
  // Randomize first batter handedness for next game
  if(typeof setBatter==='function'){
    const firstHand=Math.random()<0.5?'RHB':'LHB';
    setBatter(firstHand);
  }
  // Reset everything to inning 1
  totalPitchCount=0;
  totalStrikeouts=0;
  totalWalks=0;
  totalHits=0;
  fatigueWarningShown=false;
  pulledPitchers=[];
  ballCount=0;
  strikeCount=0;
  outCount=0;
  inningNumber=1;
  simHalfTop=true;
  simInningBreak=false;
  totalScore=0;
  teamScore=0;
  // First time ever: always home game so tutorial runs without away opener conflict
  if(!localStorage.getItem('pitchseq-sim-first-run')){
    isHomeTeam=true;
    localStorage.setItem('pitchseq-sim-first-run','1');
    console.log('HOME/AWAY: first-run branch, forced HOME');
  } else {
    const _roll=Math.random();
    isHomeTeam=_roll<0.5;
    console.log('HOME/AWAY: rolled',_roll,'→',isHomeTeam?'HOME':'AWAY');
  }
  // Persist home/away for next game so page reloads don't reset it
  localStorage.setItem('pitchseq-next-home-away',isHomeTeam?'home':'away');
  console.log('HOME/AWAY: saved to localStorage as',isHomeTeam?'home':'away');
  // Flag away opener for next game
  window._pendingAwayOpener=!isHomeTeam;
  inningRunsAllowed=0;
  inningHits=0;
  scoreboardData=[];
  gameSeq=[];
  runners={first:false,second:false,third:false};
  pendingRunnerUpdate=null;
  simLog=[];
  pitchesInAtBat=0;
  batterRevealed=false;
  secretBatterType='';
  updateFatigueUI();
  applyFatigueToVelocity();
  updateSimStatBar();
  updateSimLogUI();
  renderCount();
  hideSimAdvanceButton();
  unlockThrowButton();
  clearSimStateSession();
  // Clear sequence
  if(typeof clearAll==='function') clearAll();
  showFatigueToast('GAME OVER — LOADING REPORT...');
  setTimeout(function(){ showFatigueToast('NEW GAME — PLAY BALL!'); }, 2000);
  // Run ML update after game ends
  setTimeout(function(){
    // ML update runs after game summary loads (see setTimeout below)
  },800);
  // Show game report after reset
  // Run ML update first, then show report with fresh weights
  setTimeout(function(){
    if(typeof runMLUpdate==='function'){
      runMLUpdate().then(function(){
        showGameSummary();
      }).catch(function(){
        showGameSummary();
      });
    } else {
      showGameSummary();
    }
  },500);
}

function confirmEndGame(){
  const profile=getProfile();
  const name=profile?profile.name:'Pitcher';
  const msg='END GAME?\n\n'
    +name+' — '+totalPitchCount+' pitches\n'
    +'K: '+totalStrikeouts+' · BB: '+totalWalks+' · H: '+totalHits+'\n\n'
    +'This will reset the game to inning 1.\nAll pitch counts and fatigue will reset.';
  if(!confirm(msg)) return;
  endGame();
}

function checkPendingAwayOpener(){
  if(window._pendingAwayOpener&&simMode&&!window.tutorialActive){
    window._pendingAwayOpener=false;
    setTimeout(function(){
      showAwayGameOpener(function(){
        const awayRuns=Math.floor(Math.random()*3);
        teamScore+=awayRuns;
        const msg=awayRuns===0?'Your team did not score.':
          awayRuns===1?'Your team scored 1 run!':
          'Your team scored '+awayRuns+' runs!';
        showTeamRunsNotification(msg,function(){
          // Flip to bottom half — away team batted, now pitcher pitches bottom
          simHalfTop=false;
          updateSimStatBar();
        });
      });
    },500);
  }
}

function openCareerReport(tab){
  try{
    const raw=localStorage.getItem('pitchseq-game-history');
    const history=playerGamesFrom(raw); // ML part 1
    if(!history.length){alert('No game data available. Play some games first.');return;}
    const game=history[history.length-1];
    showGameReport(game,'GAME REPORT',function(){});
    // Switch to requested tab after modal opens
    setTimeout(function(){
      const tabBtn=document.getElementById('report-tab-'+tab);
      if(tabBtn) tabBtn.click();
    },150);
  }catch(e){alert('Could not load report.');}
}
function showGameSummary(){
  // Load the most recently saved game
  try{
    const raw=localStorage.getItem('pitchseq-game-history');
    const history=playerGamesFrom(raw); // ML part 1
    if(!history.length){alert('No game data available.');return;}
    const game=history[history.length-1];
    const totalGames=history.filter(cardNotTest).length; // step 4: test games don't count
    // Auto-trigger bundle report after every 10 games once 20+ games exist
    const shouldShowBundle=cardNotTest(game)&&totalGames>=20&&totalGames%10===0;
    const bundleNumber=Math.floor(totalGames/10);
    const openFull=function(tab){ // pitcher card (Dec 8): the full report opens from the card
    showGameReport(game,'GAME REPORT',function(){
      if(shouldShowBundle){
        const congOverlay=document.createElement('div');
        congOverlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
          +'z-index:10001;background:rgba(5,8,18,0.97);display:flex;'
          +'align-items:center;justify-content:center;flex-direction:column;gap:16px;';
        const congCard=document.createElement('div');
        congCard.style.cssText='text-align:center;padding:40px 32px;';
        congCard.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:48px;'
          +'color:#06b6d4;letter-spacing:4px;margin-bottom:8px;">BUNDLE '
          +bundleNumber+' COMPLETE</div>'
          +'<div style="font-family:\'Bebas Neue\',sans-serif;font-size:24px;'
          +'color:#e8f4fd;letter-spacing:3px;margin-bottom:16px;">'
          +totalGames+' GAMES PLAYED</div>'
          +'<div style="font-family:\'DM Mono\',monospace;font-size:11px;'
          +'color:#5a8aaa;max-width:320px;line-height:1.6;">'
          +'Loading your bundle comparison report...</div>';
        congOverlay.appendChild(congCard);
        document.body.appendChild(congOverlay);
        setTimeout(function(){
          congOverlay.remove();
          showGameReport(game,'GAME REPORT',function(){});
          setTimeout(function(){
            const bundleTab=document.getElementById('report-tab-BUNDLES');
            if(bundleTab) bundleTab.click();
          },100);
        },2500);
      }
    });
    if(tab) setTimeout(function(){
      const b=document.getElementById('report-tab-'+tab);if(b) b.click();},150);
    };
    if(!showPitcherCard(history,openFull)) openFull(null);
  }catch(e){alert('Could not load game report.');}
}
function showGameReport(game,title,onClose){
  const existing=document.getElementById('game-report-overlay');
  if(existing) existing.remove();
  const overlay=document.createElement('div');
  overlay.id='game-report-overlay';
  overlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
    +'z-index:10000;background:#ffffff;overflow-y:auto;'
    +'font-family:\'DM Mono\',monospace;';
  const card=document.createElement('div');
  card.style.cssText='background:#ffffff;max-width:100%;width:100%;'
    +'margin:0 auto;border-radius:0;padding:20px;'
    +'border:none;';
  // Header
  const hdr=document.createElement('div');
  hdr.style.cssText='display:flex;justify-content:space-between;align-items:center;'
    +'margin-bottom:16px;border-bottom:1px solid #1e3a5c;padding-bottom:12px;';
  const htitle=document.createElement('div');
  htitle.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:20px;'
    +'color:#0c4a6e;letter-spacing:3px;';
  htitle.textContent=title;
  const closeBtn=document.createElement('button');
  closeBtn.style.cssText='background:transparent;border:1px solid #0c4a6e;'
    +'color:#0c4a6e;padding:4px 10px;border-radius:4px;cursor:pointer;'
    +'font-family:\'DM Mono\',monospace;font-size:10px;';
  closeBtn.textContent='CLOSE';
  closeBtn.onclick=function(){
    overlay.remove();
    if(onClose) onClose();
    if(typeof checkPendingAwayOpener==='function') checkPendingAwayOpener();
  };
  hdr.appendChild(htitle);
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);
  // Tab bar
  const tabBar=document.createElement('div');
  tabBar.style.cssText='display:flex;flex-wrap:wrap;gap:4px;margin-bottom:16px;border-bottom:2px solid #bae6fd;';
  const tabs=['GAME','BATTER','BUNDLES','CAREER','SEQUENCES','TUNNEL','COUNTER']; // A6 part 5
  const tabContents={};
  tabs.forEach(function(t){
    const btn=document.createElement('button');
    btn.id='report-tab-'+t;
    btn.style.cssText='padding:8px 16px;border:none;background:transparent;'
      +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;'
      +'cursor:pointer;color:#5a8aaa;border-bottom:3px solid transparent;margin-bottom:-2px;';
    btn.textContent=t;
    btn.onclick=function(){
      tabs.forEach(function(t2){
        const b=document.getElementById('report-tab-'+t2);
        const c=document.getElementById('report-content-'+t2);
        if(b) b.style.cssText=b.style.cssText.replace('color:#0c4a6e;border-bottom:3px solid #0c4a6e;','color:#5a8aaa;border-bottom:3px solid transparent;');
        if(c) c.style.display='none';
      });
      btn.style.cssText=btn.style.cssText.replace('color:#5a8aaa;border-bottom:3px solid transparent;','color:#0c4a6e;border-bottom:3px solid #0c4a6e;');
      const content=document.getElementById('report-content-'+t);
      if(content) content.style.display='block';
    };
    tabBar.appendChild(btn);
    const content=document.createElement('div');
    content.id='report-content-'+t;
    content.style.display=t==='GAME'?'block':'none';
    tabContents[t]=content;
  });
  card.appendChild(tabBar);
  // Activate first tab
  const firstTab=document.getElementById('report-tab-GAME');
  if(firstTab) firstTab.style.cssText=firstTab.style.cssText.replace('color:#5a8aaa;border-bottom:3px solid transparent;','color:#0c4a6e;border-bottom:3px solid #0c4a6e;');
  // Add tab content containers to card
  tabs.forEach(function(t){card.appendChild(tabContents[t]);});
  // All game content goes into GAME tab
  const gameTab=tabContents['GAME'];buildBatterTab(tabContents['BATTER'],game); // A6 part 5
  // Summary stats
  const stats=document.createElement('div');
  stats.style.cssText='display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px;';
  function statBox(label,value,color){
    const b=document.createElement('div');
    b.style.cssText='background:#f0f9ff;border:0.5px solid #bae6fd;border-radius:6px;'
      +'padding:8px;text-align:center;';
    const v=document.createElement('div');
    v.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:22px;color:'
      +(color||'#e8f4fd')+';';
    v.textContent=value;
    const l=document.createElement('div');
    l.style.cssText='font-size:7px;color:#0c4a6e;letter-spacing:1px;margin-top:2px;font-weight:600;';
    l.textContent=label;
    b.appendChild(v);b.appendChild(l);
    return b;
  }
  stats.appendChild(statBox('PITCHES',game.pitchCount,'#0c4a6e'));
  stats.appendChild(statBox('STRIKEOUTS',game.strikeouts,'#166534'));
  stats.appendChild(statBox('WALKS',game.walks,'#991b1b'));
  stats.appendChild(statBox('HITS',game.hits,'#92400e'));
  stats.appendChild(statBox('RUNS',game.runsAllowed,'#991b1b'));
  stats.appendChild(statBox('INNINGS',game.innings,'#06b6d4'));
  gameTab.appendChild(stats);
  // Section label helper
  function sectionLabel(text){
    const s=document.createElement('div');
    s.style.cssText='font-size:8px;color:#0c4a6e;letter-spacing:2px;font-weight:700;'
      +'margin:14px 0 6px 0;text-transform:uppercase;border-top:0.5px solid #bae6fd;padding-top:10px;';
    s.textContent=text;
    gameTab.appendChild(s);
  }
  // Pitch mix chart
  sectionLabel('PITCH MIX');
  const totalPitches=Object.values(game.pitchMix||{}).reduce((a,b)=>a+b,0)||1;
  const pitchColors={'4FB':'#ef4444','2FB':'#f97316','CB':'#3b82f6','SL':'#a855f7',
    'CH':'#22c55e','CT':'#eab308','SP':'#06b6d4','SK':'#f43f5e',
    'FK':'#8b5cf6','SCR':'#ec4899','EPH':'#94a3b8','SLV':'#7c3aed',
    'SWP':'#10b981','KN':'#64748b','KC':'#6366f1'};
  Object.entries(game.pitchMix||{}).sort((a,b)=>b[1]-a[1]).forEach(function(e){
    const pk=e[0],cnt=e[1];
    const pct=Math.round(cnt/totalPitches*100);
    const row=document.createElement('div');
    row.style.cssText='display:flex;align-items:center;gap:6px;margin-bottom:4px;';
    const lbl=document.createElement('div');
    lbl.style.cssText='font-size:9px;color:#0c4a6e;width:40px;flex-shrink:0;font-weight:600;';
    lbl.textContent=pk;
    const bar=document.createElement('div');
    bar.style.cssText='flex:1;background:#e0f2fe;border-radius:2px;height:12px;';
    const fill=document.createElement('div');
    fill.style.cssText='height:100%;border-radius:2px;background:'
      +(pitchColors[pk]||'#5a8aaa')+';width:'+pct+'%;';
    bar.appendChild(fill);
    const pctLbl=document.createElement('div');
    pctLbl.style.cssText='font-size:9px;color:#0c4a6e;width:36px;text-align:right;flex-shrink:0;font-weight:600;';
    pctLbl.textContent=cnt+' ('+pct+'%)';
    row.appendChild(lbl);row.appendChild(bar);row.appendChild(pctLbl);
    gameTab.appendChild(row);
  });
  // Zone heat map
  sectionLabel('ZONE HEAT MAP');
  // Legend
  const legend=document.createElement('div');
  legend.style.cssText='display:flex;gap:10px;margin-bottom:6px;font-size:8px;';
  [['#ef4444','IN ZONE'],['#d97706','EDGE'],['#3b82f6','CHASE']].forEach(function(e){
    const item=document.createElement('div');
    item.style.cssText='display:flex;align-items:center;gap:3px;color:#8aabb8;';
    const dot=document.createElement('div');
    dot.style.cssText='width:8px;height:8px;border-radius:2px;background:'+e[0]+';';
    item.appendChild(dot);
    item.appendChild(document.createTextNode(e[1]));
    legend.appendChild(item);
  });
  gameTab.appendChild(legend);
  // Chase row top
  const chaseTop=document.createElement('div');
  chaseTop.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:180px;margin:0 auto 2px auto;';
  // Chase top: CUR is left on screen, CUL is right (catcher's POV swap)
  ['CUR','CUM','CUL'].forEach(function(zk){
    const cnt=game.zoneMap[zk]||0;
    const cell=document.createElement('div');
    cell.style.cssText='height:22px;border-radius:3px;display:flex;align-items:center;'
      +'justify-content:center;font-size:8px;font-weight:700;'
      +'background:rgba(59,130,246,'+(cnt>0?0.6:0.08)+');'
      +'color:'+(cnt>0?'#93c5fd':'#3a5a7a')+';border:0.5px solid #1e3a5c;';
    cell.textContent=cnt>0?cnt:'';
    chaseTop.appendChild(cell);
  });
  gameTab.appendChild(chaseTop);
  // Middle row: CIN + strike zone + COUT
  const midWrap=document.createElement('div');
  midWrap.style.cssText='display:flex;gap:2px;max-width:220px;margin:0 auto 2px auto;align-items:stretch;';
  // Left side chase (COUT = inside from catcher view)
  const coutCell=document.createElement('div');
  const coutCnt=game.zoneMap['COUT']||0;
  coutCell.style.cssText='width:28px;border-radius:3px;display:flex;align-items:center;'
    +'justify-content:center;font-size:8px;font-weight:700;'
    +'background:rgba(59,130,246,'+(coutCnt>0?0.6:0.08)+');'
    +'color:'+(coutCnt>0?'#93c5fd':'#3a5a7a')+';border:0.5px solid #1e3a5c;flex-shrink:0;';
  coutCell.textContent=coutCnt>0?coutCnt:'';
  midWrap.appendChild(coutCell);
  // Strike zone 3x3
  const strikeWrap=document.createElement('div');
  strikeWrap.style.cssText='flex:1;';
  // Edge top row
  const edgeTop=document.createElement('div');
  edgeTop.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-bottom:2px;';
  // Edge top: TR-CRN is left on screen, TL-CRN is right (catcher's POV swap)
  ['TR-CRN','TOP-EDG','TL-CRN'].forEach(function(zk){
    const cnt=game.zoneMap[zk]||0;
    const cell=document.createElement('div');
    cell.style.cssText='height:18px;border-radius:2px;display:flex;align-items:center;'
      +'justify-content:center;font-size:7px;font-weight:700;'
      +'background:rgba(217,119,6,'+(cnt>0?0.7:0.08)+');'
      +'color:'+(cnt>0?'#fcd34d':'#3a5a7a')+';border:0.5px solid #1e3a5c;';
    cell.textContent=cnt>0?cnt:'';
    edgeTop.appendChild(cell);
  });
  strikeWrap.appendChild(edgeTop);
  // Inner zone rows with edge sides
  // ZKC order matches catcher's POV display — TR/TM/TL left-to-right on screen
  [['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']].forEach(function(row,ri){
    const rowWrap=document.createElement('div');
    rowWrap.style.cssText='display:flex;gap:2px;margin-bottom:2px;';
    const edgeKeys=[['LFT-EDG'],['RGT-EDG']];
    // Left edge
    // LFT-EDG is on the RIGHT side of screen from catcher's view
    const leftEdgeKey=ri===1?'RGT-EDG':null;
    const leftEdgeCell=document.createElement('div');
    const leftCnt=leftEdgeKey?(game.zoneMap[leftEdgeKey]||0):0;
    leftEdgeCell.style.cssText='width:18px;border-radius:2px;display:flex;align-items:center;'
      +'justify-content:center;font-size:7px;font-weight:700;flex-shrink:0;'
      +'background:rgba(217,119,6,'+(leftEdgeKey&&leftCnt>0?0.7:0.08)+');'
      +'color:'+(leftEdgeKey&&leftCnt>0?'#fcd34d':'#3a5a7a')+';border:0.5px solid #1e3a5c;';
    leftEdgeCell.textContent=leftEdgeKey&&leftCnt>0?leftCnt:'';
    rowWrap.appendChild(leftEdgeCell);
    // Inner zones
    const innerWrap=document.createElement('div');
    innerWrap.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;flex:1;';
    const maxZone=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR'].map(z=>game.zoneMap[z]||0))||1;
    row.forEach(function(zk){
      const cnt=game.zoneMap[zk]||0;
      const intensity=cnt/maxZone;
      const cell=document.createElement('div');
      cell.style.cssText='height:30px;border-radius:2px;display:flex;align-items:center;'
        +'justify-content:center;font-size:9px;font-weight:700;'
        +'background:rgba(239,68,68,'+Math.max(0.05,intensity)+');'
        +'color:'+(intensity>0.5?'#fff':'#8aabb8')+';border:0.5px solid #1e3a5c;';
      cell.textContent=cnt>0?cnt:'';
      innerWrap.appendChild(cell);
    });
    rowWrap.appendChild(innerWrap);
    // Right edge
    // RGT-EDG is on the LEFT side of screen from catcher's view
    const rightEdgeKey=ri===1?'LFT-EDG':null;
    const rightEdgeCell=document.createElement('div');
    const rightCnt=rightEdgeKey?(game.zoneMap[rightEdgeKey]||0):0;
    rightEdgeCell.style.cssText='width:18px;border-radius:2px;display:flex;align-items:center;'
      +'justify-content:center;font-size:7px;font-weight:700;flex-shrink:0;'
      +'background:rgba(217,119,6,'+(rightEdgeKey&&rightCnt>0?0.7:0.08)+');'
      +'color:'+(rightEdgeKey&&rightCnt>0?'#fcd34d':'#3a5a7a')+';border:0.5px solid #1e3a5c;';
    rightEdgeCell.textContent=rightEdgeKey&&rightCnt>0?rightCnt:'';
    rowWrap.appendChild(rightEdgeCell);
    strikeWrap.appendChild(rowWrap);
  });
  // Edge bottom row
  const edgeBot=document.createElement('div');
  edgeBot.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-bottom:2px;';
  // Edge bottom: BR-CRN is left on screen, BL-CRN is right (catcher's POV swap)
  ['BR-CRN','BOT-EDG','BL-CRN'].forEach(function(zk){
    const cnt=game.zoneMap[zk]||0;
    const cell=document.createElement('div');
    cell.style.cssText='height:18px;border-radius:2px;display:flex;align-items:center;'
      +'justify-content:center;font-size:7px;font-weight:700;'
      +'background:rgba(217,119,6,'+(cnt>0?0.7:0.08)+');'
      +'color:'+(cnt>0?'#fcd34d':'#3a5a7a')+';border:0.5px solid #1e3a5c;';
    cell.textContent=cnt>0?cnt:'';
    edgeBot.appendChild(cell);
  });
  strikeWrap.appendChild(edgeBot);
  midWrap.appendChild(strikeWrap);
  // Right side chase (CIN = outside from catcher view)
  const cinCell=document.createElement('div');
  const cinCnt=game.zoneMap['CIN']||0;
  cinCell.style.cssText='width:28px;border-radius:3px;display:flex;align-items:center;'
    +'justify-content:center;font-size:8px;font-weight:700;'
    +'background:rgba(59,130,246,'+(cinCnt>0?0.6:0.08)+');'
    +'color:'+(cinCnt>0?'#93c5fd':'#3a5a7a')+';border:0.5px solid #1e3a5c;flex-shrink:0;';
  cinCell.textContent=cinCnt>0?cinCnt:'';
  midWrap.appendChild(cinCell);
  gameTab.appendChild(midWrap);
  // Chase row bottom
  const chaseBot=document.createElement('div');
  chaseBot.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:180px;margin:0 auto 2px auto;';
  // Chase bottom: CLO-L is right on screen, CLO-R is left (catcher's POV swap)
  ['CLO-L','CLO-M','CLO-R'].forEach(function(zk){
    const cnt=game.zoneMap[zk]||0;
    const cell=document.createElement('div');
    cell.style.cssText='height:22px;border-radius:3px;display:flex;align-items:center;'
      +'justify-content:center;font-size:8px;font-weight:700;'
      +'background:rgba(59,130,246,'+(cnt>0?0.6:0.08)+');'
      +'color:'+(cnt>0?'#93c5fd':'#3a5a7a')+';border:0.5px solid #1e3a5c;';
    cell.textContent=cnt>0?cnt:'';
    chaseBot.appendChild(cell);
  });
  gameTab.appendChild(chaseBot);
  // Count tendencies
  sectionLabel('COUNT TENDENCIES');
  const keyCountsOrder=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-0','3-1','3-2'];
  keyCountsOrder.forEach(function(ct){
    const ctData=game.countTendencies[ct];
    if(!ctData) return;
    const topPitch=Object.entries(ctData).sort((a,b)=>b[1]-a[1])[0];
    if(!topPitch) return;
      const row=document.createElement('div');
      row.style.cssText='display:flex;justify-content:space-between;'
        +'font-size:9px;color:#0c4a6e;margin-bottom:3px;font-weight:600;';
    const l=document.createElement('div');
    l.textContent='COUNT '+ct;
    const r=document.createElement('div');
    r.style.color='#0c4a6e';
    r.textContent=topPitch[0]+' ('+topPitch[1]+'x)';
    row.appendChild(l);row.appendChild(r);
    gameTab.appendChild(row);
  });
  // Key patterns
  sectionLabel('PATTERN ALERTS');
  const alerts=[];
  // First pitch fastball tendency
  const fp=game.firstPitches||{};
  const fpTotal=Object.values(fp).reduce((a,b)=>a+b,0)||1;
  const fpFB=(fp['4FB']||0)+(fp['2FB']||0)+(fp['SK']||0)+(fp['CT']||0)+(fp['SP']||0);
  if(fpFB/fpTotal>0.70) alerts.push('⚠ '+Math.round(fpFB/fpTotal*100)+'% fastball first pitch — predictable opener');
  // Most used pitch
  const topPitch=Object.entries(game.pitchMix||{}).sort((a,b)=>b[1]-a[1])[0];
  if(topPitch&&topPitch[1]/totalPitches>0.55) alerts.push('⚠ '+topPitch[0]+' used '+Math.round(topPitch[1]/totalPitches*100)+'% of time — over-reliance');
  // Most used zone
  const topZone=Object.entries(game.zoneMap||{}).sort((a,b)=>b[1]-a[1])[0];
  const totalZonePitches=Object.values(game.zoneMap||{}).reduce((a,b)=>a+b,0)||1;
  if(topZone&&topZone[1]/totalZonePitches>0.30) alerts.push('⚠ '+topZone[0]+' zone used '+Math.round(topZone[1]/totalZonePitches*100)+'% of time — location pattern');
  if(!alerts.length) alerts.push('✓ No major patterns detected — good variety!');
  alerts.forEach(function(a){
    const al=document.createElement('div');
    al.style.cssText='font-size:9px;color:#0c4a6e'
      +';margin-bottom:4px;line-height:1.4;font-weight:600;';
    al.textContent=a;
    gameTab.appendChild(al);
  });
  // First pitch location analysis for this game
  if(game.firstPitchOutcomes&&Object.keys(game.firstPitchOutcomes).length>0){
    sectionLabel('FIRST PITCH STRIKE RATE — THIS GAME');
    const fpNote=document.createElement('div');
    fpNote.style.cssText='font-size:8px;color:#475569;margin-bottom:6px;';
    fpNote.textContent='Strike = called strike, swing & miss, or foul on first pitch of at-bat.';
    gameTab.appendChild(fpNote);
    const fpEntries=Object.entries(game.firstPitchOutcomes)
      .filter(function(e){return e[1].total>=1;})
      .sort(function(a,b){
        const rateA=b[1].strikes/b[1].total;
        const rateB=a[1].strikes/a[1].total;
        return rateA-rateB;
      });
    fpEntries.forEach(function(e){
      const key=e[0],data=e[1];
      const rate=Math.round(data.strikes/data.total*100);
      const parts=key.split('→');
      const pk=parts[0],zk=parts[1]||'?';
      const row=document.createElement('div');
      row.style.cssText='margin-bottom:4px;padding:4px 6px;border-radius:4px;'
        +'background:'+(rate>=60?'#f0fff4':rate>=40?'#f0f9ff':'#fff1f0')+';';
      row.innerHTML='<div style="display:flex;justify-content:space-between;font-size:8px;font-weight:700;color:#0c4a6e;">'
        +'<span>'+pk+' → '+zk+'</span>'
        +'<span>'+data.strikes+'/'+data.total+' strikes ('
        +'<span style="color:'+(rate>=60?'#166534':rate>=40?'#0891b2':'#991b1b')+';">'+rate+'%</span>)</span>'
        +'</div>';
      gameTab.appendChild(row);
    });
  }
  // Strikeout pitch selection for this game
  sectionLabel('STRIKEOUT PITCH SELECTION');
  const gameSoPitches={};
  Object.entries(game.outcomes||{}).forEach(function(e){
    const pk=e[0];
    if(e[1]['STRIKEOUT']) gameSoPitches[pk]=(gameSoPitches[pk]||0)+e[1]['STRIKEOUT'];
  });
  const gameSoTotal=Object.values(gameSoPitches).reduce(function(a,b){return a+b;},0)||1;
  const gamePitchColors={'4FB':'#dc2626','2FB':'#ea580c','CB':'#2563eb','SL':'#9333ea',
    'CH':'#16a34a','CT':'#ca8a04','SP':'#0891b2','SK':'#e11d48',
    'FK':'#7c3aed','SCR':'#db2777','EPH':'#334155','SLV':'#6d28d9',
    'SWP':'#059669','KN':'#334155','KC':'#4f46e5'};
  if(Object.keys(gameSoPitches).length===0){
    const noSO=document.createElement('div');
    noSO.style.cssText='font-size:9px;color:#475569;margin-bottom:8px;';
    noSO.textContent='No strikeouts recorded this game.';
    gameTab.appendChild(noSO);
  } else {
    Object.entries(gameSoPitches).sort(function(a,b){return b[1]-a[1];}).forEach(function(e){
      const pk=e[0],cnt=e[1];
      const pct=Math.round(cnt/gameSoTotal*100);
      const row=document.createElement('div');
      row.style.cssText='display:flex;align-items:center;gap:6px;margin-bottom:5px;';
      const lbl=document.createElement('div');
      lbl.style.cssText='font-size:9px;color:#0c4a6e;width:40px;flex-shrink:0;font-weight:700;';
      lbl.textContent=pk;
      const bar=document.createElement('div');
      bar.style.cssText='flex:1;background:#bae6fd;border-radius:2px;height:14px;';
      const fill=document.createElement('div');
      fill.style.cssText='height:100%;border-radius:2px;background:'+(gamePitchColors[pk]||'#334155')+';width:'+pct+'%;';
      bar.appendChild(fill);
      const pctLbl=document.createElement('div');
      pctLbl.style.cssText='font-size:9px;color:#0c4a6e;width:60px;text-align:right;flex-shrink:0;font-weight:700;';
      pctLbl.textContent=cnt+' K ('+pct+'%)';
      row.appendChild(lbl);row.appendChild(bar);row.appendChild(pctLbl);
      gameTab.appendChild(row);
    });
  }
  // VS LHB and VS RHB heat maps
  sectionLabel('VS LEFT-HANDED VS RIGHT-HANDED BATTERS');
  const gameHandWrap=document.createElement('div');
  gameHandWrap.style.cssText='display:flex;gap:16px;flex-wrap:wrap;justify-content:center;';
  function buildGameHandHeatMap(container,zoneData,title){
    const box=document.createElement('div');
    box.style.cssText='flex:1;min-width:140px;max-width:220px;';
    const ttl=document.createElement('div');
    ttl.style.cssText='font-size:10px;color:#0c4a6e;font-weight:700;'
      +'text-align:center;margin-bottom:4px;letter-spacing:1px;';
    ttl.textContent=title;
    box.appendChild(ttl);
    const maxZ=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR']
      .map(function(z){return zoneData[z]||0;}))||1;
    const grid=document.createElement('div');
    grid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;';
    [['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']].forEach(function(row){
      row.forEach(function(zk){
        const cnt=zoneData[zk]||0;
        const intensity=cnt/maxZ;
        const cell=document.createElement('div');
        cell.style.cssText='height:32px;border-radius:3px;display:flex;align-items:center;'
          +'justify-content:center;font-size:9px;font-weight:700;'
          +'background:rgba(220,38,38,'+Math.max(0.06,intensity)+');'
          +'color:'+(intensity>0.4?'#fff':'#334155')+';border:1px solid #bae6fd;';
        cell.textContent=cnt>0?cnt:'';
        grid.appendChild(cell);
      });
    });
    box.appendChild(grid);
    container.appendChild(box);
  }
  buildGameHandHeatMap(gameHandWrap,game.vsLHB&&game.vsLHB.zoneMap||{},'VS LHB');
  buildGameHandHeatMap(gameHandWrap,game.vsRHB&&game.vsRHB.zoneMap||{},'VS RHB');
  gameTab.appendChild(gameHandWrap);
  // Export PDF button
  // ── Tunnel summary for this game ──
  if(game.totalTunnels>0){
    const tnSection=document.createElement('div');
    tnSection.style.cssText='margin-top:12px;';
    const tnSectionLbl=document.createElement('div');
    tnSectionLbl.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:13px;'
      +'color:#0c4a6e;letter-spacing:2px;border-bottom:1px solid #bae6fd;'
      +'padding-bottom:4px;margin-bottom:8px;';
    tnSectionLbl.textContent='TUNNEL ANALYSIS';
    tnSection.appendChild(tnSectionLbl);
    // Stats row
    const tnStats=document.createElement('div');
    tnStats.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px;';
    function tnGameStat(label,value,color){
      const box=document.createElement('div');
      box.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;'
        +'padding:8px;text-align:center;';
      box.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:22px;color:'
        +(color||'#0c4a6e')+';">'+value+'</div>'
        +'<div style="font-size:7px;color:#0c4a6e;letter-spacing:1px;font-weight:600;">'+label+'</div>';
      return box;
    }
    tnStats.appendChild(tnGameStat('TUNNELS CREATED',gameTunnelCount(game),'#0891b2')); // C6
    tnStats.appendChild(tnGameStat('AVG QUALITY',game.avgTunnelQuality+'%',
      game.avgTunnelQuality>=60?'#166534':game.avgTunnelQuality>=40?'#ca8a04':'#991b1b'));
    addPitchesInTunnelsBox(game,tnStats,tnGameStat);tnSection.appendChild(tnStats); // C6
    // Top tunnel pairs this game
    const gamePairs=Object.entries(game.tunnelPairs||{}).sort(function(a,b){return b[1]-a[1];}).slice(0,4);
    if(gamePairs.length>0){
      const pairsLabel=document.createElement('div');
      pairsLabel.style.cssText='font-size:8px;font-weight:700;color:#0c4a6e;'
        +'letter-spacing:1px;margin-bottom:4px;';
      pairsLabel.textContent='TUNNEL PAIRS THIS GAME';
      tnSection.appendChild(pairsLabel);
      gamePairs.forEach(function(e){
        const pair=e[0],count=e[1];
        const pairOutcomes=game.tunnelOutcomes&&game.tunnelOutcomes[pair]||{};
        const pairTotal=Object.values(pairOutcomes).reduce(function(a,b){return a+b;},0)||1;
        const kCount=['STRIKEOUT','SWING & MISS','CALLED STRIKE'].reduce(function(s,o){
          return s+(pairOutcomes[o]||0);},0);
        const row=document.createElement('div');
        row.style.cssText='display:flex;justify-content:space-between;align-items:center;'
          +'padding:4px 6px;border-radius:4px;margin-bottom:3px;'
          +'background:#f0f9ff;border-left:3px solid #0891b2;';
        row.innerHTML='<span style="font-size:9px;font-weight:700;color:#0c4a6e;">'+pair+'</span>'
          +'<span style="font-size:9px;color:#475569;">'+count+'x</span>'
          +'<span style="font-size:9px;font-weight:700;color:#166534;">'
          +Math.round(kCount/pairTotal*100)+'% K/Strike</span>';
        tnSection.appendChild(row);
      });
    }
    // Tunnel zone heat map
    const allTnZones={};
    Object.values(game.tunnelZones||{}).forEach(function(zoneMap){
      Object.entries(zoneMap).forEach(function(e){
        allTnZones[e[0]]=(allTnZones[e[0]]||0)+e[1];
      });
    });
    if(Object.keys(allTnZones).length>0){
      const zmLabel=document.createElement('div');
      zmLabel.style.cssText='font-size:8px;font-weight:700;color:#0c4a6e;'
        +'letter-spacing:1px;margin:8px 0 4px 0;';
      zmLabel.textContent='WHERE TUNNELS WERE CREATED (CATCHER\'S POV)';
      tnSection.appendChild(zmLabel);
      const zmNote=document.createElement('div');
      zmNote.style.cssText='font-size:7px;color:#475569;margin-bottom:6px;';
      zmNote.textContent='Heat map shows landing zones of tunneled pitches this game.';
      tnSection.appendChild(zmNote);
      // Inner zone grid
      const innerZones=[['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']];
      const innerMax=Math.max.apply(null,
        ['TL','TM','TR','ML','MM','MR','BL','BM','BR'].map(function(z){return allTnZones[z]||0;}))||1;
      const zmGrid=document.createElement('div');
      zmGrid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);'
        +'gap:3px;max-width:180px;margin:0 auto 6px auto;';
      innerZones.forEach(function(row){
        row.forEach(function(zk){
          const cnt=allTnZones[zk]||0;
          const intensity=cnt/innerMax;
          const cell=document.createElement('div');
          cell.style.cssText='height:36px;border-radius:3px;display:flex;align-items:center;'
            +'justify-content:center;font-size:10px;font-weight:700;border:0.5px solid #bae6fd;'
            +'background:rgba(8,145,178,'+Math.max(0.06,intensity).toFixed(2)+');'
            +'color:'+(intensity>0.4?'#fff':'#334155')+';';
          cell.textContent=cnt>0?cnt:'';
          zmGrid.appendChild(cell);
        });
      });
      tnSection.appendChild(zmGrid);
      // Edge and chase summary
      const edgeZones=['TL-CRN','TR-CRN','BL-CRN','BR-CRN','TOP-EDG','BOT-EDG','LFT-EDG','RGT-EDG'];
      const chaseZones=['CUL','CUM','CUR','CLO-L','CLO-M','CLO-R','CIN','COUT'];
      const edgeTotal=edgeZones.reduce(function(s,z){return s+(allTnZones[z]||0);},0);
      const chaseTotal=chaseZones.reduce(function(s,z){return s+(allTnZones[z]||0);},0);
      const innerTotal=['TL','TM','TR','ML','MM','MR','BL','BM','BR']
        .reduce(function(s,z){return s+(allTnZones[z]||0);},0);
      const grandTotal=edgeTotal+chaseTotal+innerTotal||1;
      const zoneSummary=document.createElement('div');
      zoneSummary.style.cssText='display:flex;gap:8px;justify-content:center;'
        +'font-size:8px;font-weight:700;margin-bottom:4px;';
      zoneSummary.innerHTML='<span style="color:#dc2626;">IN ZONE: '+Math.round(innerTotal/grandTotal*100)+'%</span>'
        +'<span style="color:#d97706;">EDGE: '+Math.round(edgeTotal/grandTotal*100)+'%</span>'
        +'<span style="color:#2563eb;">CHASE: '+Math.round(chaseTotal/grandTotal*100)+'%</span>';
      tnSection.appendChild(zoneSummary);
    }
    gameTab.appendChild(tnSection);
  }
  // Add inning tracking note for future feature
  // ── Contact by inning section ──
  if(game.contactByInning&&Object.keys(game.contactByInning).length>0){
    const cbiSection=document.createElement('div');
    cbiSection.style.cssText='margin-top:12px;';
    const cbiLabel=document.createElement('div');
    cbiLabel.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:13px;'
      +'color:#0c4a6e;letter-spacing:2px;border-bottom:1px solid #bae6fd;'
      +'padding-bottom:4px;margin-bottom:8px;';
    cbiLabel.textContent='CONTACT BY INNING';
    cbiSection.appendChild(cbiLabel);
    const cbiNote=document.createElement('div');
    cbiNote.style.cssText='font-size:8px;color:#475569;margin-bottom:8px;';
    cbiNote.textContent='Contact = hits + fouls + weak contact. Rising contact late in game may indicate fatigue.';
    cbiSection.appendChild(cbiNote);
    const innings=Object.keys(game.contactByInning).map(Number).sort(function(a,b){return a-b;});
    innings.forEach(function(inn){
      const data=game.contactByInning[inn];
      const contactCount=data.hits+data.fouls+data.weakContact;
      const contactPct=data.total>0?Math.round(contactCount/data.total*100):0;
      const hitPct=data.total>0?Math.round(data.hits/data.total*100):0;
      const row=document.createElement('div');
      row.style.cssText='margin-bottom:5px;';
      const rowHdr=document.createElement('div');
      rowHdr.style.cssText='display:flex;justify-content:space-between;'
        +'font-size:8px;font-weight:700;color:#0c4a6e;margin-bottom:2px;';
      rowHdr.innerHTML='<span>INN '+inn+'</span>'
        +'<span style="color:'+(hitPct>15?'#991b1b':contactPct>40?'#ca8a04':'#166534')+'">'
        +contactCount+' contacts ('+contactPct+'%) — '+data.hits+' hits</span>';
      row.appendChild(rowHdr);
      // Contact bar
      const barWrap=document.createElement('div');
      barWrap.style.cssText='display:flex;height:10px;border-radius:3px;overflow:hidden;'
        +'background:#f0f9ff;border:0.5px solid #bae6fd;';
      // Hits (red)
      if(data.hits>0){
        const hitBar=document.createElement('div');
        hitBar.style.cssText='background:#991b1b;width:'+Math.round(data.hits/data.total*100)+'%;';
        barWrap.appendChild(hitBar);
      }
      // Fouls (amber)
      if(data.fouls>0){
        const foulBar=document.createElement('div');
        foulBar.style.cssText='background:#ca8a04;width:'+Math.round(data.fouls/data.total*100)+'%;';
        barWrap.appendChild(foulBar);
      }
      // Weak contact (blue)
      if(data.weakContact>0){
        const weakBar=document.createElement('div');
        weakBar.style.cssText='background:#1d4ed8;width:'+Math.round(data.weakContact/data.total*100)+'%;';
        barWrap.appendChild(weakBar);
      }
      row.appendChild(barWrap);
      cbiSection.appendChild(row);
    });
    // Legend
    const cbiLegend=document.createElement('div');
    cbiLegend.style.cssText='display:flex;gap:10px;margin-top:6px;font-size:8px;font-weight:700;';
    cbiLegend.innerHTML='<span><span style="display:inline-block;width:10px;height:10px;'
      +'background:#991b1b;border-radius:2px;vertical-align:middle;margin-right:3px;"></span>Hits</span>'
      +'<span><span style="display:inline-block;width:10px;height:10px;'
      +'background:#ca8a04;border-radius:2px;vertical-align:middle;margin-right:3px;"></span>Fouls</span>'
      +'<span><span style="display:inline-block;width:10px;height:10px;'
      +'background:#1d4ed8;border-radius:2px;vertical-align:middle;margin-right:3px;"></span>Weak Contact</span>';
    cbiSection.appendChild(cbiLegend);
    gameTab.appendChild(cbiSection);
  }
  const exportBtn=document.createElement('button');
  exportBtn.style.cssText='width:100%;margin-top:16px;padding:10px;border-radius:6px;'
    +'border:1px solid #0c4a6e;background:#e0f2fe;color:#0c4a6e;'
    +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;cursor:pointer;';
  exportBtn.textContent='EXPORT REPORT TO PDF';
  exportBtn.onclick=function(){
    try{
      const raw=localStorage.getItem('pitchseq-game-history');
      const history=playerGamesFrom(raw); // ML part 1
      const exportData={
        tab:'game',
        game:history[history.length-1]||null,
        profile:typeof getProfile==='function'?getProfile():null,
        generatedAt:Date.now()
      };
      localStorage.setItem('pitchseq-report-export',JSON.stringify(exportData));
      window.open('report.html?tab=game','_blank');
    }catch(e){alert('Could not export report.');}
  };
  gameTab.appendChild(exportBtn);
  // Build BUNDLES tab
  const bundlesTab=tabContents['BUNDLES'];
  try{
    const raw=localStorage.getItem('pitchseq-game-history');
    const allGames=playerGamesFrom(raw).filter(cardNotTest); // ML part 1; step 4: no tests
    if(allGames.length<2){
      const msg=document.createElement('div');
      msg.style.cssText='padding:20px;text-align:center;font-size:11px;color:#334155;';
      msg.textContent='Play at least 2 games to see bundle analysis.';
      bundlesTab.appendChild(msg);
    } else {
      // Split into bundles of 10
      const bundles=[];
      for(let i=0;i<allGames.length;i+=10){
        bundles.push(allGames.slice(i,i+10));
      }
      // Bundle section label
      function bLabel(text){
        const s=document.createElement('div');
        s.style.cssText='font-size:11px;color:#0c4a6e;letter-spacing:2px;font-weight:700;'
          +'margin:16px 0 8px 0;text-transform:uppercase;border-top:2px solid #0c4a6e;padding-top:10px;';
        s.textContent=text;
        bundlesTab.appendChild(s);
      }
      // Bundle avg helper
      function bundleAvg(bundle,key){
        const vals=bundle.map(function(g){return g[key]||0;});
        return Math.round(vals.reduce(function(a,b){return a+b;},0)/bundle.length*10)/10;
      }
      // 1. Strikeout rate line chart
      bLabel('STRIKEOUT RATE PER GAME');
      const soCanvas=document.createElement('canvas');
      soCanvas.style.cssText='width:100%;max-height:200px;';
      bundlesTab.appendChild(soCanvas);
      const soLabels=allGames.map(function(g,i){return 'G'+(i+1);});
      const soData=allGames.map(function(g){return g.strikeouts||0;});
      new Chart(soCanvas,{
        type:'line',
        data:{
          labels:soLabels,
          datasets:[{
            label:'Strikeouts',
            data:soData,
            borderColor:'#166534',
            backgroundColor:'rgba(22,101,52,0.1)',
            borderWidth:2,
            pointBackgroundColor:'#166534',
            tension:0.3,
            fill:true
          }]
        },
        options:{
          responsive:true,
          plugins:{legend:{display:false}},
          scales:{
            y:{beginAtZero:true,ticks:{color:'#0c4a6e',font:{weight:'bold'}},grid:{color:'#e0f2fe'}},
            x:{ticks:{color:'#0c4a6e',font:{weight:'bold'}},grid:{display:false}}
          }
        }
      });
      // Bundle divider lines on chart
      // 2. Pitch mix by bundle — grouped bar chart
      bLabel('PITCH MIX BY BUNDLE');
      const pmCanvas=document.createElement('canvas');
      pmCanvas.style.cssText='width:100%;max-height:220px;';
      bundlesTab.appendChild(pmCanvas);
      // Get all pitch types across all games
      const allPitchTypes={};
      allGames.forEach(function(g){Object.keys(g.pitchMix||{}).forEach(function(pk){allPitchTypes[pk]=true;});});
      const pitchTypeList=Object.keys(allPitchTypes);
      const pitchChartColors={'4FB':'#dc2626','2FB':'#ea580c','CB':'#2563eb','SL':'#9333ea',
        'CH':'#16a34a','CT':'#ca8a04','SP':'#0891b2','SK':'#e11d48',
        'FK':'#7c3aed','SCR':'#db2777','EPH':'#475569','SLV':'#6d28d9',
        'SWP':'#059669','KN':'#475569','KC':'#4f46e5'};
      const bundleLabels=bundles.map(function(b,i){
        return 'Bundle '+(i+1)+'\n('+b.length+' games)';
      });
      const pmDatasets=pitchTypeList.map(function(pk){
        return {
          label:pk,
          data:bundles.map(function(bundle){
            const total=bundle.reduce(function(s,g){return s+Object.values(g.pitchMix||{}).reduce(function(a,b){return a+b;},0);},0)||1;
            const count=bundle.reduce(function(s,g){return s+((g.pitchMix||{})[pk]||0);},0);
            return Math.round(count/total*100);
          }),
          backgroundColor:pitchChartColors[pk]||'#475569'
        };
      });
      new Chart(pmCanvas,{
        type:'bar',
        data:{labels:bundleLabels,datasets:pmDatasets},
        options:{
          responsive:true,
          plugins:{legend:{position:'bottom',labels:{color:'#0c4a6e',font:{weight:'bold'},boxWidth:12}}},
          scales:{
            x:{stacked:false,ticks:{color:'#0c4a6e',font:{weight:'bold'}},grid:{display:false}},
            y:{stacked:false,beginAtZero:true,max:100,
              ticks:{color:'#0c4a6e',font:{weight:'bold'},callback:function(v){return v+'%';}},
              grid:{color:'#e0f2fe'}}
          }
        }
      });
      // 3. Zone heat maps side by side per bundle
      bLabel('ZONE DISTRIBUTION BY BUNDLE');
      const hmWrap=document.createElement('div');
      hmWrap.style.cssText='display:flex;gap:12px;flex-wrap:wrap;justify-content:center;';
      bundles.forEach(function(bundle,bi){
        const hmBox=document.createElement('div');
        hmBox.style.cssText='flex:1;min-width:140px;max-width:220px;';
        const hmTitle=document.createElement('div');
        hmTitle.style.cssText='font-size:10px;color:#0c4a6e;font-weight:700;'
          +'text-align:center;margin-bottom:4px;letter-spacing:1px;';
        hmTitle.textContent='BUNDLE '+(bi+1)+' ('+bundle.length+' games)';
        hmBox.appendChild(hmTitle);
        // Aggregate zone map for this bundle
        const zoneAgg={};
        bundle.forEach(function(g){
          Object.entries(g.zoneMap||{}).forEach(function(e){
            zoneAgg[e[0]]=(zoneAgg[e[0]]||0)+e[1];
          });
        });
        const zoneOrder=[['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']];
        const maxZ=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR'].map(function(z){return zoneAgg[z]||0;}))||1;
        const grid=document.createElement('div');
        grid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;';
        zoneOrder.forEach(function(row){
          row.forEach(function(zk){
            const cnt=zoneAgg[zk]||0;
            const intensity=cnt/maxZ;
            const cell=document.createElement('div');
            cell.style.cssText='height:32px;border-radius:3px;display:flex;align-items:center;'
              +'justify-content:center;font-size:9px;font-weight:700;'
              +'background:rgba(220,38,38,'+Math.max(0.06,intensity)+');'
              +'color:'+(intensity>0.4?'#fff':'#334155')+';border:1px solid #e0f2fe;';
            cell.textContent=cnt>0?cnt:'';
            grid.appendChild(cell);
          });
        });
        hmBox.appendChild(grid);
        hmWrap.appendChild(hmBox);
      });
      bundlesTab.appendChild(hmWrap);
      // 4. First pitch strike % by bundle — stat with trend arrows
      bLabel('FIRST PITCH TENDENCIES BY BUNDLE');
      const fpTable=document.createElement('div');
      fpTable.style.cssText='width:100%;';
      // Header
      const fpHdr=document.createElement('div');
      fpHdr.style.cssText='display:grid;grid-template-columns:1fr repeat('+bundles.length+',1fr);'
        +'gap:4px;margin-bottom:4px;';
      const fpHdrLabel=document.createElement('div');
      fpHdrLabel.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;';
      fpHdrLabel.textContent='PITCH';
      fpHdr.appendChild(fpHdrLabel);
      bundles.forEach(function(b,i){
        const h=document.createElement('div');
        h.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;text-align:center;';
        h.textContent='B'+(i+1);
        fpHdr.appendChild(h);
      });
      fpTable.appendChild(fpHdr);
      // Get all first pitch types
      const fpTypes={};
      allGames.forEach(function(g){Object.keys(g.firstPitches||{}).forEach(function(pk){fpTypes[pk]=true;});});
      Object.keys(fpTypes).forEach(function(pk){
        const row=document.createElement('div');
        row.style.cssText='display:grid;grid-template-columns:1fr repeat('+bundles.length+',1fr);'
          +'gap:4px;margin-bottom:3px;padding:3px 0;border-bottom:1px solid #e0f2fe;';
        const label=document.createElement('div');
        label.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;';
        label.textContent=pk;
        row.appendChild(label);
        let prevPct=null;
        bundles.forEach(function(bundle){
          const totalFP=bundle.reduce(function(s,g){return s+Object.values(g.firstPitches||{}).reduce(function(a,b){return a+b;},0);},0)||1;
          const count=bundle.reduce(function(s,g){return s+((g.firstPitches||{})[pk]||0);},0);
          const pct=Math.round(count/totalFP*100);
          const cell=document.createElement('div');
          cell.style.cssText='font-size:9px;font-weight:700;text-align:center;';
          let arrow='';
          let arrowColor='#0c4a6e';
          if(prevPct!==null){
            if(pct>prevPct){arrow=' ↑';arrowColor='#166534';}
            else if(pct<prevPct){arrow=' ↓';arrowColor='#991b1b';}
            else{arrow=' →';arrowColor='#475569';}
          }
          cell.innerHTML='<span style="color:#0c4a6e;">'+pct+'%</span>'
            +'<span style="color:'+arrowColor+';">'+arrow+'</span>';
          row.appendChild(cell);
          prevPct=pct;
        });
        fpTable.appendChild(row);
      });
      bundlesTab.appendChild(fpTable);
      // Strikeout pitch selection across all games
      bLabel('STRIKEOUT PITCH SELECTION');
      const bundleSoPitches={};
      allGames.forEach(function(g){
        Object.entries(g.outcomes||{}).forEach(function(e){
          const pk=e[0];
          if(e[1]['STRIKEOUT']) bundleSoPitches[pk]=(bundleSoPitches[pk]||0)+e[1]['STRIKEOUT'];
        });
      });
      const bundleSoTotal=Object.values(bundleSoPitches).reduce(function(a,b){return a+b;},0)||1;
      const bundlePitchColors={'4FB':'#dc2626','2FB':'#ea580c','CB':'#2563eb','SL':'#9333ea',
        'CH':'#16a34a','CT':'#ca8a04','SP':'#0891b2','SK':'#e11d48',
        'FK':'#7c3aed','SCR':'#db2777','EPH':'#334155','SLV':'#6d28d9',
        'SWP':'#059669','KN':'#334155','KC':'#4f46e5'};
      if(Object.keys(bundleSoPitches).length===0){
        const noSO=document.createElement('div');
        noSO.style.cssText='font-size:9px;color:#475569;margin-bottom:8px;';
        noSO.textContent='No strikeout data yet.';
        bundlesTab.appendChild(noSO);
      } else {
        Object.entries(bundleSoPitches).sort(function(a,b){return b[1]-a[1];}).forEach(function(e){
          const pk=e[0],cnt=e[1];
          const pct=Math.round(cnt/bundleSoTotal*100);
          const row=document.createElement('div');
          row.style.cssText='display:flex;align-items:center;gap:6px;margin-bottom:5px;';
          const lbl=document.createElement('div');
          lbl.style.cssText='font-size:9px;color:#0c4a6e;width:40px;flex-shrink:0;font-weight:700;';
          lbl.textContent=pk;
          const bar=document.createElement('div');
          bar.style.cssText='flex:1;background:#bae6fd;border-radius:2px;height:14px;';
          const fill=document.createElement('div');
          fill.style.cssText='height:100%;border-radius:2px;background:'+(bundlePitchColors[pk]||'#334155')+';width:'+pct+'%;';
          bar.appendChild(fill);
          const pctLbl=document.createElement('div');
          pctLbl.style.cssText='font-size:9px;color:#0c4a6e;width:60px;text-align:right;flex-shrink:0;font-weight:700;';
          pctLbl.textContent=cnt+' K ('+pct+'%)';
          row.appendChild(lbl);row.appendChild(bar);row.appendChild(pctLbl);
          bundlesTab.appendChild(row);
        });
      }
      // VS LHB and VS RHB heat maps
      bLabel('VS LEFT-HANDED VS RIGHT-HANDED BATTERS');
      const bundleHandWrap=document.createElement('div');
      bundleHandWrap.style.cssText='display:flex;gap:16px;flex-wrap:wrap;justify-content:center;';
      // Aggregate vsLHB and vsRHB across all games
      const bundleVsLHB={zoneMap:{}};
      const bundleVsRHB={zoneMap:{}};
      allGames.forEach(function(g){
        Object.entries((g.vsLHB||{}).zoneMap||{}).forEach(function(e){
          bundleVsLHB.zoneMap[e[0]]=(bundleVsLHB.zoneMap[e[0]]||0)+e[1];
        });
        Object.entries((g.vsRHB||{}).zoneMap||{}).forEach(function(e){
          bundleVsRHB.zoneMap[e[0]]=(bundleVsRHB.zoneMap[e[0]]||0)+e[1];
        });
      });
      function buildBundleHandHeatMap(container,zoneData,title){
        const box=document.createElement('div');
        box.style.cssText='flex:1;min-width:140px;max-width:220px;';
        const ttl=document.createElement('div');
        ttl.style.cssText='font-size:10px;color:#0c4a6e;font-weight:700;'
          +'text-align:center;margin-bottom:4px;letter-spacing:1px;';
        ttl.textContent=title;
        box.appendChild(ttl);
        const maxZ=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR']
          .map(function(z){return zoneData[z]||0;}))||1;
        const grid=document.createElement('div');
        grid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;';
        [['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']].forEach(function(row){
          row.forEach(function(zk){
            const cnt=zoneData[zk]||0;
            const intensity=cnt/maxZ;
            const cell=document.createElement('div');
            cell.style.cssText='height:32px;border-radius:3px;display:flex;align-items:center;'
              +'justify-content:center;font-size:9px;font-weight:700;'
              +'background:rgba(220,38,38,'+Math.max(0.06,intensity)+');'
              +'color:'+(intensity>0.4?'#fff':'#334155')+';border:1px solid #bae6fd;';
            cell.textContent=cnt>0?cnt:'';
            grid.appendChild(cell);
          });
        });
        box.appendChild(grid);
        container.appendChild(box);
      }
      buildBundleHandHeatMap(bundleHandWrap,bundleVsLHB.zoneMap,'VS LHB');
      buildBundleHandHeatMap(bundleHandWrap,bundleVsRHB.zoneMap,'VS RHB');
      bundlesTab.appendChild(bundleHandWrap);
      // ── Trends & Evolution Section ──
      bLabel('TRENDS & EVOLUTION');
      renderTrends(bundlesTab,allGames); // ML part 5e: trends from trendsView
      if(TRENDS_OLD){ // old trends (old ML confidence); switched off, removed later
      // Dynamic comparison window based on ML confidence
      const mlConf=window._mlWeights?window._mlWeights.confidence:0;
      let windowSize;
      let windowLabel;
      if(mlConf>=0.60){
        windowSize=3;
        windowLabel='Last 3 games vs career average (HIGH adaptation speed)';
      } else if(mlConf>=0.30){
        windowSize=5;
        windowLabel='Last 5 games vs career average (MEDIUM adaptation speed)';
      } else {
        windowSize=Math.max(1,Math.floor(allGames.length/2));
        windowLabel='First half vs second half (LOW adaptation speed)';
      }
      const recentGames=allGames.slice(-windowSize);
      const baselineGames=allGames.slice(0,-windowSize);
      if(baselineGames.length===0){
        const notEnough=document.createElement('div');
        notEnough.style.cssText='font-size:9px;color:#475569;padding:8px;';
        notEnough.textContent='Play more games to see trend analysis. Need at least '+(windowSize+1)+' games total.';
        bundlesTab.appendChild(notEnough);
      } else {
        // Helper: aggregate count tendencies across games
        function aggCountTend(games){
          const agg={};
          games.forEach(function(g){
            Object.entries(g.countTendencies||{}).forEach(function(e){
              const ct=e[0];
              if(!agg[ct]) agg[ct]={};
              Object.entries(e[1]).forEach(function(pe){
                agg[ct][pe[0]]=(agg[ct][pe[0]]||0)+pe[1];
              });
            });
          });
          return agg;
        }
        // Helper: get top pitch pct for a count
        function topPitchPct(ctData){
          if(!ctData) return {pk:'',pct:0};
          const total=Object.values(ctData).reduce(function(a,b){return a+b;},0)||1;
          const top=Object.entries(ctData).sort(function(a,b){return b[1]-a[1];})[0];
          return top?{pk:top[0],pct:Math.round(top[1]/total*100)}:{pk:'',pct:0};
        }
        // Helper: zone coverage score (how many zones used >5%)
        function zoneCoverageScore(games){
          const zm={};
          games.forEach(function(g){
            Object.entries(g.zoneMap||{}).forEach(function(e){
              zm[e[0]]=(zm[e[0]]||0)+e[1];
            });
          });
          const total=Object.values(zm).reduce(function(a,b){return a+b;},0)||1;
          const zones=['TL','TM','TR','ML','MM','MR','BL','BM','BR'];
          return zones.filter(function(z){return (zm[z]||0)/total>0.05;}).length;
        }
        // Helper: sequence variety score
        function seqVarietyScore(games){
          const seqs={};
          games.forEach(function(g){
            Object.entries(g.sequences||{}).forEach(function(e){
              seqs[e[0]]=(seqs[e[0]]||0)+e[1];
            });
          });
          const total=Object.values(seqs).reduce(function(a,b){return a+b;},0)||1;
          const topSeq=Object.values(seqs).sort(function(a,b){return b-a;})[0]||0;
          return Math.round((1-topSeq/total)*100);
        }
        // Helper: velocity variation score
        function veloVarScore(games){
          const velos=[];
          games.forEach(function(g){(g.velocities||[]).forEach(function(v){if(v>0)velos.push(v);});});
          if(velos.length<2) return 0;
          const mean=velos.reduce(function(a,b){return a+b;},0)/velos.length;
          const std=Math.sqrt(velos.reduce(function(s,v){return s+(v-mean)*(v-mean);},0)/velos.length);
          return Math.min(100,Math.round(std/mean*500));
        }
        // Calculate Pattern Intelligence Scores
        function calcPatternScore(games){
          if(!games.length) return 0;
          const ctAgg=aggCountTend(games);
          // Count variety (25pts): avg predictability across key counts
          const keyCounts=['0-0','0-2','1-0','3-2'];
          let countScore=25;
          keyCounts.forEach(function(ct){
            const top=topPitchPct(ctAgg[ct]);
            if(top.pct>=70) countScore-=6;
            else if(top.pct>=55) countScore-=3;
          });
          countScore=Math.max(0,countScore);
          // Zone coverage (25pts)
          const zones=zoneCoverageScore(games);
          const zoneScore=Math.min(25,Math.round(zones/9*25));
          // Sequence variety (25pts)
          const seqScore=Math.min(25,Math.round(seqVarietyScore(games)/100*25));
          // Velocity variation (25pts)
          const veloScore=Math.min(25,Math.round(veloVarScore(games)/100*25));
          return countScore+zoneScore+seqScore+veloScore;
        }
        const recentScore=calcPatternScore(recentGames);
        const baselineScore=calcPatternScore(baselineGames);
        const scoreDiff=recentScore-baselineScore;
        // ── Pattern Intelligence Score — shown immediately ──
        const scoreBox=document.createElement('div');
        scoreBox.style.cssText='border-radius:8px;padding:14px;margin-bottom:12px;'
          +'border:2px solid '+(scoreDiff>=0?'#166534':'#991b1b')+';'
          +'background:'+(scoreDiff>=0?'#f0fff4':'#fff1f0')+';';
        const scoreTitle=document.createElement('div');
        scoreTitle.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:18px;'
          +'letter-spacing:2px;color:#0c4a6e;margin-bottom:6px;';
        scoreTitle.textContent='PATTERN INTELLIGENCE SCORE';
        const scoreRow=document.createElement('div');
        scoreRow.style.cssText='display:flex;align-items:baseline;gap:12px;margin-bottom:6px;';
        const scoreNum=document.createElement('div');
        scoreNum.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:42px;'
          +'color:'+(scoreDiff>=0?'#166534':'#991b1b')+';';
        scoreNum.textContent=recentScore;
        const scoreDiffEl=document.createElement('div');
        scoreDiffEl.style.cssText='font-size:14px;font-weight:700;'
          +'color:'+(scoreDiff>=0?'#166534':'#991b1b')+';';
        scoreDiffEl.textContent=(scoreDiff>=0?'↑ +':'↓ ')+scoreDiff+' from baseline';
        scoreRow.appendChild(scoreNum);
        scoreRow.appendChild(scoreDiffEl);
        const scoreNote=document.createElement('div');
        scoreNote.style.cssText='font-size:9px;color:#475569;margin-bottom:4px;';
        scoreNote.textContent=windowLabel;
        const mlSpeedEl=document.createElement('div');
        mlSpeedEl.style.cssText='font-size:9px;font-weight:700;color:#0c4a6e;';
        mlSpeedEl.textContent='ML ADAPTATION: '+(mlConf>=0.60?'HIGH':mlConf>=0.30?'MEDIUM':'LOW')
          +' ('+Math.round(mlConf*100)+'% confidence)';
        scoreBox.appendChild(scoreTitle);
        scoreBox.appendChild(scoreRow);
        scoreBox.appendChild(scoreNote);
        scoreBox.appendChild(mlSpeedEl);
        bundlesTab.appendChild(scoreBox);
        // ── Regression Alert ──
        if(scoreDiff<=-10){
          const regAlert=document.createElement('div');
          regAlert.style.cssText='background:#991b1b;border-radius:8px;padding:12px;'
            +'margin-bottom:12px;';
          regAlert.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
            +'color:#fff;letter-spacing:2px;margin-bottom:4px;">🚨 REGRESSION DETECTED</div>'
            +'<div style="font-size:9px;color:#fecaca;line-height:1.6;">'
            +'Your pitching patterns have become MORE predictable in recent games. '
            +'The batter is learning faster than you are adjusting. '
            +'Review the count predictability and sequence patterns below and make changes immediately.</div>';
          bundlesTab.appendChild(regAlert);
        } else if(scoreDiff>=-5&&scoreDiff<0){
          const warnAlert=document.createElement('div');
          warnAlert.style.cssText='background:#92400e;border-radius:8px;padding:12px;'
            +'margin-bottom:12px;';
          warnAlert.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
            +'color:#fff;letter-spacing:2px;margin-bottom:4px;">⚠ SLIGHT REGRESSION</div>'
            +'<div style="font-size:9px;color:#fde68a;line-height:1.6;">'
            +'Your patterns are slightly more predictable recently. '
            +'Monitor your count tendencies and sequence variety closely.</div>';
          bundlesTab.appendChild(warnAlert);
        }
        // ── Count Predictability Trend ──
        const trendSubLabel=function(text){
          const s=document.createElement('div');
          s.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;letter-spacing:1px;'
            +'margin:10px 0 4px 0;text-transform:uppercase;';
          s.textContent=text;
          bundlesTab.appendChild(s);
        };
        trendSubLabel('COUNT PREDICTABILITY & OUTCOME TREND');
        // Count type definitions
        const countTypes={
          '0-0':'early','1-0':'hitter','2-0':'hitter','3-0':'hitter',
          '0-1':'early','1-1':'even','2-1':'even',
          '0-2':'finish','1-2':'finish','2-2':'finish','3-2':'finish',
          '3-1':'hitter'
        };
        const countGoals={
          'early':'GET AHEAD — goal: any strike',
          'hitter':'SURVIVE — goal: throw strike without damage',
          'even':'STAY COMPETITIVE — goal: gain count advantage',
          'finish':'FINISH BATTER — goal: strikeout or weak contact'
        };
        // Helper: get outcome rates from countOutcomes across games
        function aggCountOutcomes(games){
          const agg={};
          games.forEach(function(g){
            Object.entries(g.countOutcomes||{}).forEach(function(e){
              const ct=e[0];
              if(!agg[ct]) agg[ct]={};
              Object.entries(e[1]).forEach(function(oe){
                agg[ct][oe[0]]=(agg[ct][oe[0]]||0)+oe[1];
              });
            });
          });
          return agg;
        }
        function getStrikeRate(ctOutcomes){
          if(!ctOutcomes) return 0;
          const strikes=['STRIKE','CALLED STRIKE','SWING & MISS','FOUL',
            'FOUL (STRAIGHT BACK)','FOUL (PULLED)','FOUL (LATE)',
            'CHECK SWING (STRIKE)','STRIKEOUT'];
          const total=Object.values(ctOutcomes).reduce(function(a,b){return a+b;},0)||1;
          const strTotal=strikes.reduce(function(s,k){return s+(ctOutcomes[k]||0);},0);
          return Math.round(strTotal/total*100);
        }
        function getFinishRate(ctOutcomes){
          if(!ctOutcomes) return 0;
          const finish=['STRIKEOUT','SWING & MISS'];
          const total=Object.values(ctOutcomes).reduce(function(a,b){return a+b;},0)||1;
          const finTotal=finish.reduce(function(s,k){return s+(ctOutcomes[k]||0);},0);
          return Math.round(finTotal/total*100);
        }
        function getFoulRate(ctOutcomes){
          if(!ctOutcomes) return 0;
          const fouls=['FOUL','FOUL (STRAIGHT BACK)','FOUL (PULLED)','FOUL (LATE)'];
          const total=Object.values(ctOutcomes).reduce(function(a,b){return a+b;},0)||1;
          const foulTotal=fouls.reduce(function(s,k){return s+(ctOutcomes[k]||0);},0);
          return Math.round(foulTotal/total*100);
        }
        function getDamageRate(ctOutcomes){
          if(!ctOutcomes) return 0;
          const damage=['SINGLE','DOUBLE','TRIPLE','HOME RUN','WALK','CALLED BALL'];
          const total=Object.values(ctOutcomes).reduce(function(a,b){return a+b;},0)||1;
          const dmgTotal=damage.reduce(function(s,k){return s+(ctOutcomes[k]||0);},0);
          return Math.round(dmgTotal/total*100);
        }
        const baseCtAgg=aggCountTend(baselineGames);
        const recentCtAgg=aggCountTend(recentGames);
        const baseCtOut=aggCountOutcomes(baselineGames);
        const recentCtOut=aggCountOutcomes(recentGames);
        const keyCounts=['0-0','0-1','0-2','1-0','1-2','2-2','3-2'];
        keyCounts.forEach(function(ct){
          const baseTop=topPitchPct(baseCtAgg[ct]);
          const recentTop=topPitchPct(recentCtAgg[ct]);
          if(!baseTop.pk&&!recentTop.pk) return;
          const countType=countTypes[ct]||'early';
          const isFinish=countType==='finish';
          const isHitter=countType==='hitter';
          // Predictability change
          const predImproving=recentTop.pct<baseTop.pct;
          const predChange=recentTop.pct-baseTop.pct;
          // Outcome evaluation
          let verdict='';
          let verdictColor='#475569';
          let bgColor='#f0f9ff';
          if(isFinish){
            const baseFinish=getFinishRate(baseCtOut[ct]);
            const recentFinish=getFinishRate(recentCtOut[ct]);
            const baseFoul=getFoulRate(baseCtOut[ct]);
            const recentFoul=getFoulRate(recentCtOut[ct]);
            const finishImproving=recentFinish>baseFinish;
            const foulRegressing=recentFoul>baseFoul+10;
            if(!predImproving&&!finishImproving&&foulRegressing){
              verdict='🚨 CRITICAL — predictable AND not finishing, foul rate rising';
              verdictColor='#fff';bgColor='#991b1b';
            } else if(!predImproving&&!finishImproving){
              verdict='⚠ REGRESSING — more predictable, fewer strikeouts';
              verdictColor='#991b1b';bgColor='#fff1f0';
            } else if(foulRegressing&&!finishImproving){
              verdict='⚠ MONITOR — foul rate rising, prolonging at-bats';
              verdictColor='#92400e';bgColor='#fffbeb';
            } else if(finishImproving){
              verdict='✓ IMPROVING — finishing batters more effectively';
              verdictColor='#166534';bgColor='#f0fff4';
            } else if(predImproving){
              verdict='→ MONITOR — less predictable but finish rate unchanged';
              verdictColor='#475569';bgColor='#f0f9ff';
            }
            const isCritical=bgColor==='#991b1b';
            const textColor=isCritical?'#fef3c7':'#0c4a6e';
            const subTextColor=isCritical?'#fde68a':'#475569';
            const hasOutcomeData=recentCtOut[ct]&&Object.keys(recentCtOut[ct]).length>0;
            const finishPct=getFinishRate(recentCtOut[ct]);
            const foulPct=getFoulRate(recentCtOut[ct]);
            function miniBar(pct,color){
              return '<div style="display:inline-flex;align-items:center;gap:4px;vertical-align:middle;">'
                +'<div style="width:60px;height:8px;background:rgba(0,0,0,0.15);border-radius:4px;display:inline-block;">'
                +'<div style="width:'+pct+'%;height:100%;background:'+color+';border-radius:4px;"></div></div>'
                +'<span style="font-size:9px;font-weight:700;">'+pct+'%</span></div>';
            }
            const row=document.createElement('div');
            row.style.cssText='margin-bottom:6px;padding:8px;border-radius:6px;background:'+bgColor+';'
              +(isCritical?'border:2px solid #7f1d1d;':'');
            let outcomeHtml='';
            if(hasOutcomeData){
              outcomeHtml='<div style="margin:6px 0;display:flex;flex-direction:column;gap:4px;">'
                +'<div style="display:flex;align-items:center;gap:8px;">'
                +'<span style="font-size:8px;color:'+subTextColor+';width:72px;flex-shrink:0;">FINISH RATE</span>'
                +miniBar(finishPct,finishPct>=50?'#166534':finishPct>=30?'#ca8a04':'#991b1b')
                +'</div>'
                +'<div style="display:flex;align-items:center;gap:8px;">'
                +'<span style="font-size:8px;color:'+subTextColor+';width:72px;flex-shrink:0;">FOUL RATE</span>'
                +miniBar(foulPct,foulPct<=15?'#166534':foulPct<=25?'#ca8a04':'#991b1b')
                +'</div></div>';
            } else {
              outcomeHtml='<div style="font-size:8px;color:'+subTextColor+';margin:4px 0;font-style:italic;">'
                +'Outcome data building — play more games for full analysis</div>';
            }
            row.innerHTML='<div style="font-size:9px;font-weight:700;color:'+textColor+';margin-bottom:3px;">'
              +ct+' COUNT ('+countGoals[countType]+')</div>'
              +'<div style="font-size:8px;font-weight:700;color:'+subTextColor+';margin-bottom:2px;">'
              +'Top pitch: '+(baseTop.pk||'?')+' '
              +'<span style="color:'+(predImproving?(isCritical?'#86efac':'#166534'):(isCritical?'#fca5a5':'#991b1b'))+'">'
              +baseTop.pct+'% → '+recentTop.pct+'% '+(predImproving?'↓ less predictable':'↑ more predictable')
              +'</span></div>'
              +outcomeHtml
              +'<div style="font-size:9px;font-weight:700;color:'+(isCritical?'#fef3c7':verdictColor)+';">'+verdict+'</div>';
            bundlesTab.appendChild(row);
          } else {
            const baseStrike=getStrikeRate(baseCtOut[ct]);
            const recentStrike=getStrikeRate(recentCtOut[ct]);
            const baseDamage=getDamageRate(baseCtOut[ct]);
            const recentDamage=getDamageRate(recentCtOut[ct]);
            const strikeImproving=recentStrike>=baseStrike;
            const damageWorse=recentDamage>baseDamage+10;
            if(!predImproving&&damageWorse){
              verdict='🚨 CRITICAL — predictable AND giving up more damage';
              verdictColor='#fff';bgColor='#991b1b';
            } else if(!predImproving&&!strikeImproving){
              verdict='⚠ REGRESSING — more predictable, fewer strikes';
              verdictColor='#991b1b';bgColor='#fff1f0';
            } else if(!predImproving&&strikeImproving){
              verdict='→ MONITOR — predictable but still generating strikes';
              verdictColor='#92400e';bgColor='#fffbeb';
            } else if(predImproving&&strikeImproving){
              verdict='✓ IMPROVING — less predictable AND more strikes';
              verdictColor='#166534';bgColor='#f0fff4';
            } else if(predImproving){
              verdict='→ MONITOR — less predictable but strike rate unchanged';
              verdictColor='#475569';bgColor='#f0f9ff';
            }
            const isCritical2=bgColor==='#991b1b';
            const textColor2=isCritical2?'#fef3c7':'#0c4a6e';
            const subTextColor2=isCritical2?'#fde68a':'#475569';
            const hasOutcomeData2=recentCtOut[ct]&&Object.keys(recentCtOut[ct]).length>0;
            const strikePct=getStrikeRate(recentCtOut[ct]);
            const damagePct=getDamageRate(recentCtOut[ct]);
            function miniBar2(pct,color){
              return '<div style="display:inline-flex;align-items:center;gap:4px;vertical-align:middle;">'
                +'<div style="width:60px;height:8px;background:rgba(0,0,0,0.15);border-radius:4px;display:inline-block;">'
                +'<div style="width:'+pct+'%;height:100%;background:'+color+';border-radius:4px;"></div></div>'
                +'<span style="font-size:9px;font-weight:700;">'+pct+'%</span></div>';
            }
            const row=document.createElement('div');
            row.style.cssText='margin-bottom:6px;padding:8px;border-radius:6px;background:'+bgColor+';'
              +(isCritical2?'border:2px solid #7f1d1d;':'');
            let outcomeHtml2='';
            if(hasOutcomeData2){
              outcomeHtml2='<div style="margin:6px 0;display:flex;flex-direction:column;gap:4px;">'
                +'<div style="display:flex;align-items:center;gap:8px;">'
                +'<span style="font-size:8px;color:'+subTextColor2+';width:72px;flex-shrink:0;">STRIKE RATE</span>'
                +miniBar2(strikePct,strikePct>=60?'#166534':strikePct>=40?'#ca8a04':'#991b1b')
                +'</div>'
                +'<div style="display:flex;align-items:center;gap:8px;">'
                +'<span style="font-size:8px;color:'+subTextColor2+';width:72px;flex-shrink:0;">DAMAGE RATE</span>'
                +miniBar2(damagePct,damagePct<=10?'#166534':damagePct<=25?'#ca8a04':'#991b1b')
                +'</div></div>';
            } else {
              outcomeHtml2='<div style="font-size:8px;color:'+subTextColor2+';margin:4px 0;font-style:italic;">'
                +'Outcome data building — play more games for full analysis</div>';
            }
            row.innerHTML='<div style="font-size:9px;font-weight:700;color:'+textColor2+';margin-bottom:3px;">'
              +ct+' COUNT ('+countGoals[countType]+')</div>'
              +'<div style="font-size:8px;font-weight:700;color:'+subTextColor2+';margin-bottom:2px;">'
              +'Top pitch: '+(baseTop.pk||'?')+' '
              +'<span style="color:'+(predImproving?(isCritical2?'#86efac':'#166534'):(isCritical2?'#fca5a5':'#991b1b'))+'">'
              +baseTop.pct+'% → '+recentTop.pct+'% '+(predImproving?'↓ less predictable':'↑ more predictable')
              +'</span></div>'
              +outcomeHtml2
              +'<div style="font-size:9px;font-weight:700;color:'+(isCritical2?'#fef3c7':verdictColor)+';">'+verdict+'</div>';
            bundlesTab.appendChild(row);
          }
        });
        // ── Zone Coverage Trend ──
        trendSubLabel('ZONE COVERAGE TREND');
        const baseZones=zoneCoverageScore(baselineGames);
        const recentZones=zoneCoverageScore(recentGames);
        const zoneImproving=recentZones>=baseZones;
        const zoneTrendEl=document.createElement('div');
        zoneTrendEl.style.cssText='padding:5px 6px;border-radius:4px;margin-bottom:5px;'
          +'background:'+(zoneImproving?'#f0fff4':'#fff1f0')+';'
          +'font-size:9px;font-weight:700;';
        zoneTrendEl.innerHTML='<span style="color:#475569;">Zones used (baseline): '+baseZones+'/9</span> '
          +'<span style="color:'+(zoneImproving?'#166534':'#991b1b')+';">'
          +(zoneImproving?'↑ ':'↓ ')+'Recent: '+recentZones+'/9 '
          +(zoneImproving?'✓ EXPANDING':'⚠ SHRINKING')+'</span>';
        bundlesTab.appendChild(zoneTrendEl);
        // ── Sequence Variety Trend ──
        trendSubLabel('SEQUENCE VARIETY TREND');
        const baseSeq=seqVarietyScore(baselineGames);
        const recentSeq=seqVarietyScore(recentGames);
        const seqImproving=recentSeq>=baseSeq;
        const seqTrendEl=document.createElement('div');
        seqTrendEl.style.cssText='padding:5px 6px;border-radius:4px;margin-bottom:5px;'
          +'background:'+(seqImproving?'#f0fff4':'#fff1f0')+';'
          +'font-size:9px;font-weight:700;';
        seqTrendEl.innerHTML='<span style="color:#475569;">Sequence variety (baseline): '+baseSeq+'%</span> '
          +'<span style="color:'+(seqImproving?'#166534':'#991b1b')+';">'
          +(seqImproving?'↑ ':'↓ ')+'Recent: '+recentSeq+'% '
          +(seqImproving?'✓ MORE VARIETY':'⚠ LESS VARIETY')+'</span>';
        bundlesTab.appendChild(seqTrendEl);
        // ── Velocity Variation Trend ──
        trendSubLabel('VELOCITY VARIATION TREND');
        const baseVelo=veloVarScore(baselineGames);
        const recentVelo=veloVarScore(recentGames);
        const veloImproving=recentVelo>=baseVelo;
        const veloTrendEl=document.createElement('div');
        veloTrendEl.style.cssText='padding:5px 6px;border-radius:4px;margin-bottom:5px;'
          +'background:'+(veloImproving?'#f0fff4':'#fff1f0')+';'
          +'font-size:9px;font-weight:700;';
        veloTrendEl.innerHTML='<span style="color:#475569;">Speed variation (baseline): '+baseVelo+'%</span> '
          +'<span style="color:'+(veloImproving?'#166534':'#991b1b')+';">'
          +(veloImproving?'↑ ':'↓ ')+'Recent: '+recentVelo+'% '
          +(veloImproving?'✓ MORE DECEPTIVE':'⚠ MORE PREDICTABLE')+'</span>';
        bundlesTab.appendChild(veloTrendEl);
      }
      } // TRENDS_OLD
    }
  }catch(e){
    const err=document.createElement('div');
    err.style.cssText='padding:20px;color:#991b1b;font-size:11px;';
    err.textContent='Error loading bundle data: '+e.message;
    bundlesTab.appendChild(err);
  }
  // Bundles export button
  const bundlesExportBtn=document.createElement('button');
  bundlesExportBtn.style.cssText='width:100%;margin-top:16px;padding:10px;border-radius:6px;'
    +'border:1px solid #0c4a6e;background:#e0f2fe;color:#0c4a6e;'
    +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;cursor:pointer;';
  bundlesExportBtn.textContent='EXPORT BUNDLES REPORT TO PDF';
  bundlesExportBtn.onclick=function(){
    try{
      const raw=localStorage.getItem('pitchseq-game-history');
      const history=playerGamesFrom(raw).filter(cardNotTest); // ML part 1; step 4
      const exportData={
        tab:'bundles',
        games:history,
        trends:trendsForExport(history), // ML part 5f
        mlWeights:window._mlWeights||null,
        profile:typeof getProfile==='function'?getProfile():null,
        generatedAt:Date.now()
      };
      localStorage.setItem('pitchseq-report-export',JSON.stringify(exportData));
      window.open('report.html?tab=bundles','_blank');
    }catch(e){alert('Could not export report.');}
  };
  tabContents['BUNDLES'].appendChild(bundlesExportBtn);
  // Build CAREER tab
  const careerTab=tabContents['CAREER'];
  try{
    const raw=localStorage.getItem('pitchseq-game-history');
    const allGames=playerGamesFrom(raw); // ML part 1
    if(allGames.length<1){
      const msg=document.createElement('div');
      msg.style.cssText='padding:20px;text-align:center;font-size:11px;color:#334155;';
      msg.textContent='Play at least 1 game to see career stats.';
      careerTab.appendChild(msg);
    } else {
      // Career section label helper
      function cLabel(text){
        const s=document.createElement('div');
        s.style.cssText='font-size:11px;color:#0c4a6e;letter-spacing:2px;font-weight:700;'
          +'margin:16px 0 8px 0;text-transform:uppercase;border-top:2px solid #0c4a6e;padding-top:10px;';
        s.textContent=text;
        careerTab.appendChild(s);
      }
      // Build bundles for trend comparison
      const cBundles=[];
      for(let i=0;i<allGames.length;i+=10){
        cBundles.push(allGames.slice(i,i+10));
      }
      const recentBundle=cBundles[cBundles.length-1];
      const histBundles=cBundles.slice(0,cBundles.length-1);
      // Helper: average a stat across a set of games
      function gameAvg(games,key){
        if(!games.length) return 0;
        return games.reduce(function(s,g){return s+(g[key]||0);},0)/games.length;
      }
      // Helper: trend flag comparing recent bundle vs historical average
      function trendFlag(recentVal,histVal){
        if(histBundles.length===0) return {arrow:'—',color:'#475569',label:'BASELINE'};
        const diff=recentVal-histVal;
        const pct=histVal>0?Math.abs(diff/histVal)*100:0;
        if(pct<5) return {arrow:'→',color:'#475569',label:'STABLE'};
        if(diff>0) return {arrow:'↑',color:'#166534',label:'IMPROVING'};
        return {arrow:'↓',color:'#991b1b',label:'DECLINING'};
      }
      // Helper: strength label based on rate
      function strengthLabel(metric,value){
        const thresholds={
          kRate:{strength:4,developing:2},
          bbRate:{strength:1,developing:2,invert:true},
          hRate:{strength:2,developing:4,invert:true},
          runsRate:{strength:1,developing:2,invert:true}
        };
        const t=thresholds[metric];
        if(!t) return {label:'—',color:'#475569'};
        if(t.invert){
          if(value<=t.strength) return {label:'STRENGTH',color:'#166534'};
          if(value<=t.developing) return {label:'DEVELOPING',color:'#ca8a04'};
          return {label:'FOCUS AREA',color:'#991b1b'};
        }
        if(value>=t.strength) return {label:'STRENGTH',color:'#166534'};
        if(value>=t.developing) return {label:'DEVELOPING',color:'#ca8a04'};
        return {label:'FOCUS AREA',color:'#991b1b'};
      }
      // Calculate career stats
      const totalGames=allGames.length;
      const totalPitches=allGames.reduce(function(s,g){return s+(g.pitchCount||0);},0);
      const careerK=gameAvg(allGames,'strikeouts');
      const careerBB=gameAvg(allGames,'walks');
      const careerH=gameAvg(allGames,'hits');
      const careerR=gameAvg(allGames,'runsAllowed');
      // Recent bundle averages
      const recentK=gameAvg(recentBundle,'strikeouts');
      const recentBB=gameAvg(recentBundle,'walks');
      const recentH=gameAvg(recentBundle,'hits');
      const recentR=gameAvg(recentBundle,'runsAllowed');
      // Historical averages
      const histGames=histBundles.flat();
      const histK=gameAvg(histGames,'strikeouts');
      const histBB=gameAvg(histGames,'walks');
      const histH=gameAvg(histGames,'hits');
      const histR=gameAvg(histGames,'runsAllowed');
      // Trend flags
      const kTrend=trendFlag(recentK,histK);
      const bbTrend=trendFlag(recentBB,histBB);
      const hTrend=trendFlag(recentH,histH);
      const rTrend=trendFlag(recentR,histR);
      // Summary header
      cLabel('CAREER OVERVIEW');
      const summaryGrid=document.createElement('div');
      summaryGrid.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;';
      function careerStatBox(label,value,metric,trend,strength){
        const box=document.createElement('div');
        box.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;padding:10px;';
        const val=document.createElement('div');
        val.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:24px;color:#0c4a6e;';
        val.textContent=typeof value==='number'?value.toFixed(1):value;
        const lbl=document.createElement('div');
        lbl.style.cssText='font-size:8px;color:#0c4a6e;font-weight:700;letter-spacing:1px;margin-top:2px;';
        lbl.textContent=label;
        const trendRow=document.createElement('div');
        trendRow.style.cssText='display:flex;justify-content:space-between;align-items:center;margin-top:6px;';
        const trendEl=document.createElement('div');
        trendEl.style.cssText='font-size:12px;font-weight:700;color:'+trend.color+';';
        trendEl.textContent=trend.arrow+' '+trend.label;
        const strengthEl=document.createElement('div');
        strengthEl.style.cssText='font-size:8px;font-weight:700;color:'+strength.color+
          ';background:'+(strength.color==='#166534'?'#dcfce7':strength.color==='#ca8a04'?'#fef9c3':'#fee2e2')+
          ';padding:2px 6px;border-radius:4px;';
        strengthEl.textContent=strength.label;
        trendRow.appendChild(trendEl);
        trendRow.appendChild(strengthEl);
        box.appendChild(val);
        box.appendChild(lbl);
        box.appendChild(trendRow);
        return box;
      }
      // Two wide boxes at top
      const topGrid=document.createElement('div');
      topGrid.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;';
      const gamesBox=document.createElement('div');
      gamesBox.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;padding:10px;text-align:center;';
      gamesBox.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:32px;color:#0c4a6e;">'+totalGames+'</div>'
        +'<div style="font-size:8px;color:#0c4a6e;font-weight:700;letter-spacing:1px;">TOTAL GAMES</div>';
      const pitchesBox=document.createElement('div');
      pitchesBox.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;padding:10px;text-align:center;';
      pitchesBox.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:32px;color:#0c4a6e;">'+totalPitches+'</div>'
        +'<div style="font-size:8px;color:#0c4a6e;font-weight:700;letter-spacing:1px;">TOTAL PITCHES</div>';
      topGrid.appendChild(gamesBox);
      topGrid.appendChild(pitchesBox);
      careerTab.appendChild(topGrid);
      summaryGrid.appendChild(careerStatBox('K PER GAME',careerK,'kRate',kTrend,strengthLabel('kRate',careerK)));
      summaryGrid.appendChild(careerStatBox('BB PER GAME',careerBB,'bbRate',bbTrend,strengthLabel('bbRate',careerBB)));
      summaryGrid.appendChild(careerStatBox('HITS PER GAME',careerH,'hRate',hTrend,strengthLabel('hRate',careerH)));
      summaryGrid.appendChild(careerStatBox('RUNS PER GAME',careerR,'runsRate',rTrend,strengthLabel('runsRate',careerR)));
      careerTab.appendChild(summaryGrid);
      renderScoutCareer(careerTab,allGames,cLabel); // ML part 5c: the scouting report
      // ML Transparency Section (old ML; switched off by SCOUT_CAREER_OLD, removed later)
      if(SCOUT_CAREER_OLD&&window._mlWeights&&window._mlWeights.confidence>=0.10){
        const ml=window._mlWeights;
        const conf=ml.confidence||0;
        const confPct=Math.round(conf*100);
        cLabel('WHAT THE BATTER HAS LEARNED');
        // Adaptation score header
        const adaptBox=document.createElement('div');
        adaptBox.style.cssText='background:#fff8f0;border:2px solid #92400e;border-radius:8px;'
          +'padding:12px;margin-bottom:12px;';
        const adaptTitle=document.createElement('div');
        adaptTitle.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
          +'color:#92400e;letter-spacing:2px;margin-bottom:4px;';
        adaptTitle.textContent='BATTER ADAPTATION: '+confPct+'%'
          +' ('+ml.gamesAnalyzed+' games)';
        const adaptBar=document.createElement('div');
        adaptBar.style.cssText='width:100%;background:#fde8d0;border-radius:4px;height:8px;margin-bottom:6px;';
        const adaptFill=document.createElement('div');
        adaptFill.style.cssText='width:'+confPct+'%;height:100%;border-radius:4px;'
          +'background:#92400e;';
        adaptBar.appendChild(adaptFill);
        const adaptNote=document.createElement('div');
        adaptNote.style.cssText='font-size:9px;color:#92400e;line-height:1.5;';
        adaptNote.textContent=confPct<40?
          'The batter is just starting to learn your patterns. Keep playing to increase adaptation.':
          confPct<70?
          'The batter has learned several of your tendencies. Mix your sequences to stay unpredictable.':
          'The batter is highly adapted to your patterns. Significant variety is needed to fool it.';
        adaptBox.appendChild(adaptTitle);
        adaptBox.appendChild(adaptBar);
        adaptBox.appendChild(adaptNote);
        careerTab.appendChild(adaptBox);
        // Count predictability
        const mlSubLabel=function(text){
          const s=document.createElement('div');
          s.style.cssText='font-size:9px;color:#92400e;font-weight:700;letter-spacing:1px;'
            +'margin:10px 0 4px 0;text-transform:uppercase;';
          s.textContent=text;
          careerTab.appendChild(s);
        };
        mlSubLabel('COUNT PREDICTABILITY');
        const counts=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-2'];
        counts.forEach(function(ct){
          const ctData=ml.countWeights&&ml.countWeights[ct];
          if(!ctData) return;
          const topEntry=Object.entries(ctData).sort(function(a,b){return b[1]-a[1];})[0];
          if(!topEntry||topEntry[1]<0.3) return;
          const pct=Math.round(topEntry[1]*100);
          const isHigh=pct>=60;
          const row=document.createElement('div');
          row.style.cssText='display:flex;justify-content:space-between;align-items:center;'
            +'margin-bottom:4px;padding:4px 6px;border-radius:4px;'
            +'background:'+(isHigh?'#fff1f0':'#f0f9ff')+';';
          const l=document.createElement('div');
          l.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;';
          l.textContent=ct+' COUNT — '+topEntry[0]+' '+pct+'% of the time';
          const r=document.createElement('div');
          r.style.cssText='font-size:9px;font-weight:700;color:'+(isHigh?'#991b1b':'#166534')+';';
          r.textContent=isHigh?'⚠ HIGH':'✓ OK';
          row.appendChild(l);row.appendChild(r);
          careerTab.appendChild(row);
        });
        // Zone tendencies
        mlSubLabel('ZONE TENDENCIES');
        if(ml.hotZones&&ml.hotZones.length){
          const zoneRow=document.createElement('div');
          zoneRow.style.cssText='margin-bottom:4px;';
          const hotEl=document.createElement('div');
          hotEl.style.cssText='font-size:9px;color:#991b1b;font-weight:700;margin-bottom:3px;';
          hotEl.textContent='⚠ BATTER LOOKS HERE: '+ml.hotZones.join(', ');
          const coldEl=document.createElement('div');
          coldEl.style.cssText='font-size:9px;color:#166534;font-weight:700;';
          coldEl.textContent='✓ BATTER IGNORES: '+(ml.coldZones||[]).join(', ');
          zoneRow.appendChild(hotEl);
          zoneRow.appendChild(coldEl);
          careerTab.appendChild(zoneRow);
        }
        // Sequence patterns
        mlSubLabel('SEQUENCE PATTERNS');
        const seqWeights=ml.sequenceWeights||{};
        Object.entries(seqWeights).forEach(function(e){
          const prev=e[0],nextMap=e[1];
          const topNext=Object.entries(nextMap).sort(function(a,b){return b[1]-a[1];})[0];
          if(!topNext||topNext[1]<0.5) return;
          const pct=Math.round(topNext[1]*100);
          const row=document.createElement('div');
          row.style.cssText='display:flex;justify-content:space-between;align-items:center;'
            +'margin-bottom:4px;padding:4px 6px;border-radius:4px;background:#fff1f0;';
          const l=document.createElement('div');
          l.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;';
          l.textContent='After '+prev+' → '+topNext[0]+' '+pct+'% of the time';
          const r=document.createElement('div');
          r.style.cssText='font-size:9px;font-weight:700;color:#991b1b;';
          r.textContent='⚠ PREDICTABLE';
          row.appendChild(l);row.appendChild(r);
          careerTab.appendChild(row);
        });
        // Velocity patterns
        if(ml.velocityProfile){
          mlSubLabel('VELOCITY PATTERNS');
          const vp=ml.velocityProfile;
          const varScore=vp.velocityVariation?Math.round(vp.velocityVariation.variationScore*100):0;
          const avgPct=Math.round((vp.allPitches.meanPct||0)*100);
          const dropPct=Math.round((vp.fatigueCurve.totalDropPct||0)*100);
          const veloBox=document.createElement('div');
          veloBox.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;'
            +'padding:8px;margin-bottom:6px;';
          veloBox.innerHTML='<div style="font-size:9px;color:#0c4a6e;font-weight:700;margin-bottom:4px;">'
            +'Average velocity: '+avgPct+'% of max'
            +(dropPct>5?'<br>Late game drop: -'+dropPct+'% after pitch 40':'')
            +'<br>Speed variation score: '+varScore+'%'
            +(varScore<40?' — <span style="color:#991b1b;font-weight:700;">LOW — batter has timed your velocity</span>':
              varScore<65?' — <span style="color:#ca8a04;font-weight:700;">MODERATE</span>':
              ' — <span style="color:#166534;font-weight:700;">HIGH — velocity deception working</span>')
            +'</div>';
          if(dropPct>5){
            const dropNote=document.createElement('div');
            dropNote.style.cssText='font-size:9px;color:#991b1b;font-weight:700;';
            dropNote.textContent='⚠ Batter adjusts timing after pitch 40 as your velocity drops.';
            veloBox.appendChild(dropNote);
          }
          careerTab.appendChild(veloBox);
        }
        // First pitch tendency
        mlSubLabel('FIRST PITCH TENDENCY');
        const fpWeights=ml.firstPitchWeights||{};
        const topFP=Object.entries(fpWeights).sort(function(a,b){return b[1]-a[1];})[0];
        if(topFP&&topFP[1]>0.5){
          const fpEl=document.createElement('div');
          fpEl.style.cssText='padding:4px 6px;border-radius:4px;background:#fff1f0;'
            +'font-size:9px;color:#991b1b;font-weight:700;margin-bottom:4px;';
          fpEl.textContent='⚠ '+Math.round(topFP[1]*100)+'% first pitch '
            +topFP[0]+' — the batter is sitting on your opener.';
          careerTab.appendChild(fpEl);
        } else {
          const fpEl=document.createElement('div');
          fpEl.style.cssText='padding:4px 6px;border-radius:4px;background:#f0fff4;'
            +'font-size:9px;color:#166534;font-weight:700;margin-bottom:4px;';
          fpEl.textContent='✓ Good first pitch variety — batter cannot predict your opener.';
          careerTab.appendChild(fpEl);
        }
        // Coaching recommendations
        mlSubLabel('COACHING RECOMMENDATIONS');
        const recs=[];
        if(topFP&&topFP[1]>0.6)
          recs.push('Vary your first pitch — throw '+topFP[0]+' less than 50% of the time to open at-bats.');
        const highCountEntries=counts.filter(function(ct){
          const ctData=ml.countWeights&&ml.countWeights[ct];
          if(!ctData) return false;
          const top=Object.entries(ctData).sort(function(a,b){return b[1]-a[1];})[0];
          return top&&top[1]>=0.65;
        });
        if(highCountEntries.length>2)
          recs.push('You are predictable in '+highCountEntries.length+' counts. Change pitch selection in at least 2 of them.');
        if(ml.hotZones&&ml.hotZones.length)
          recs.push('Expand your zone coverage — the batter ignores '+((ml.coldZones||[]).slice(0,2).join(' and '))+'. Use these zones more.');
        const vp=ml.velocityProfile;
        if(vp&&vp.velocityVariation&&vp.velocityVariation.variationScore<0.4)
          recs.push('Increase speed variation — try throwing 5+ mph below your average occasionally to disrupt batter timing.');
        if(vp&&vp.fatigueCurve&&vp.fatigueCurve.totalDropPct>0.07)
          recs.push('Your velocity drops significantly late in games. Use more breaking balls and changeups after pitch 40.');
        if(!recs.length)
          recs.push('Good variety overall — keep mixing your sequences and locations to stay unpredictable.');
        recs.forEach(function(rec){
          const recEl=document.createElement('div');
          recEl.style.cssText='font-size:9px;color:#0c4a6e;font-weight:600;'
            +'margin-bottom:5px;padding:4px 6px;border-left:3px solid #0c4a6e;'
            +'background:#f0f9ff;line-height:1.5;';
          recEl.textContent='→ '+rec;
          careerTab.appendChild(recEl);
        });
      }
      // Stage B — Trend line charts
      cLabel('PERFORMANCE TRENDS');
      const trendCanvas=document.createElement('canvas');
      trendCanvas.style.cssText='width:100%;max-height:250px;';
      careerTab.appendChild(trendCanvas);
      const gameLabels=allGames.map(function(g,i){return 'G'+(i+1);});
      new Chart(trendCanvas,{
        type:'line',
        data:{
          labels:gameLabels,
          datasets:[
            {
              label:'K per game',
              data:allGames.map(function(g){return g.strikeouts||0;}),
              borderColor:'#166534',
              backgroundColor:'rgba(22,101,52,0.05)',
              borderWidth:2,
              pointBackgroundColor:'#166534',
              pointRadius:3,
              tension:0.3,
              fill:false
            },
            {
              label:'BB per game',
              data:allGames.map(function(g){return g.walks||0;}),
              borderColor:'#991b1b',
              backgroundColor:'rgba(153,27,27,0.05)',
              borderWidth:2,
              pointBackgroundColor:'#991b1b',
              pointRadius:3,
              tension:0.3,
              fill:false
            },
            {
              label:'H per game',
              data:allGames.map(function(g){return g.hits||0;}),
              borderColor:'#92400e',
              backgroundColor:'rgba(146,64,14,0.05)',
              borderWidth:2,
              pointBackgroundColor:'#92400e',
              pointRadius:3,
              tension:0.3,
              fill:false
            }
          ]
        },
        options:{
          responsive:true,
          interaction:{mode:'index',intersect:false},
          plugins:{
            legend:{
              position:'bottom',
              labels:{
                color:'#0c4a6e',
                font:{weight:'bold'},
                boxWidth:12
              }
            },
            tooltip:{
              callbacks:{
                title:function(items){return 'Game '+items[0].label.replace('G','');}
              }
            }
          },
          scales:{
            y:{
              beginAtZero:true,
              ticks:{color:'#0c4a6e',font:{weight:'bold'}},
              grid:{color:'#e0f2fe'}
            },
            x:{
              ticks:{color:'#0c4a6e',font:{weight:'bold'}},
              grid:{display:false}
            }
          }
        }
      });
      // Bundle divider annotations
      if(cBundles.length>1){
        const dividerNote=document.createElement('div');
        dividerNote.style.cssText='font-size:8px;color:#475569;text-align:center;margin-top:4px;';
        dividerNote.textContent='Bundle breaks every 10 games — vertical reference for trend comparison';
        careerTab.appendChild(dividerNote);
      }
      // ── Contact Rate Trend ──
      cLabel('CONTACT RATE TREND (ML DIFFICULTY ASSESSMENT)');
      const contactNote=document.createElement('div');
      contactNote.style.cssText='font-size:8px;color:#475569;margin-bottom:6px;line-height:1.5;';
      contactNote.textContent='Rising contact rate over time indicates the ML batter is adapting. '
        +'Fouls = batter making contact but not driving ball. Hits = quality contact.';
      careerTab.appendChild(contactNote);
      const contactCanvas=document.createElement('canvas');
      contactCanvas.style.cssText='width:100%;max-height:220px;';
      careerTab.appendChild(contactCanvas);
      // Calculate contact rates per game
      const contactRateData=allGames.map(function(g){
        if(!g.contactByInning) return null;
        const totals=Object.values(g.contactByInning).reduce(function(acc,inn){
          return {
            hits:acc.hits+(inn.hits||0),
            fouls:acc.fouls+(inn.fouls||0),
            weakContact:acc.weakContact+(inn.weakContact||0),
            total:acc.total+(inn.total||0)
          };
        },{hits:0,fouls:0,weakContact:0,total:0});
        if(!totals.total) return null;
        return {
          contactPct:Math.round((totals.hits+totals.fouls+totals.weakContact)/totals.total*100),
          hitPct:Math.round(totals.hits/totals.total*100),
          foulPct:Math.round(totals.fouls/totals.total*100)
        };
      });
      const hasContactData=contactRateData.some(function(d){return d!==null;});
      if(hasContactData){
        new Chart(contactCanvas,{
          type:'line',
          data:{
            labels:gameLabels,
            datasets:[
              {
                label:'Total contact %',
                data:contactRateData.map(function(d){return d?d.contactPct:null;}),
                borderColor:'#0891b2',
                backgroundColor:'rgba(8,145,178,0.05)',
                borderWidth:2,
                pointBackgroundColor:'#0891b2',
                pointRadius:3,
                tension:0.3,
                fill:false,
                spanGaps:true
              },
              {
                label:'Hit %',
                data:contactRateData.map(function(d){return d?d.hitPct:null;}),
                borderColor:'#991b1b',
                backgroundColor:'rgba(153,27,27,0.05)',
                borderWidth:2,
                pointBackgroundColor:'#991b1b',
                pointRadius:3,
                tension:0.3,
                fill:false,
                spanGaps:true
              },
              {
                label:'Foul %',
                data:contactRateData.map(function(d){return d?d.foulPct:null;}),
                borderColor:'#ca8a04',
                backgroundColor:'rgba(202,138,4,0.05)',
                borderWidth:2,
                pointBackgroundColor:'#ca8a04',
                pointRadius:3,
                tension:0.3,
                fill:false,
                spanGaps:true
              }
            ]
          },
          options:{
            responsive:true,
            interaction:{mode:'index',intersect:false},
            plugins:{
              legend:{
                position:'bottom',
                labels:{color:'#0c4a6e',font:{weight:'bold'},boxWidth:12}
              },
              tooltip:{
                callbacks:{
                  title:function(items){return 'Game '+items[0].label.replace('G','');}
                }
              }
            },
            scales:{
              y:{
                beginAtZero:true,
                max:100,
                ticks:{
                  color:'#0c4a6e',
                  font:{weight:'bold'},
                  callback:function(v){return v+'%';}
                },
                grid:{color:'#e0f2fe'}
              },
              x:{
                ticks:{color:'#0c4a6e',font:{weight:'bold'}},
                grid:{display:false}
              }
            }
          }
        });
        // ML assessment note
        const recentGames=allGames.filter(function(g){return g.contactByInning;}).slice(-5);
        const earlyGames=allGames.filter(function(g){return g.contactByInning;}).slice(0,5);
        if(recentGames.length>=2&&earlyGames.length>=2){
          function avgContact(games){
            const tot=games.reduce(function(acc,g){
              const t=Object.values(g.contactByInning||{}).reduce(function(s,inn){
                return {
                  contact:s.contact+(inn.hits||0)+(inn.fouls||0)+(inn.weakContact||0),
                  total:s.total+(inn.total||0)
                };
              },{contact:0,total:0});
              return {contact:acc.contact+t.contact,total:acc.total+t.total};
            },{contact:0,total:0});
            return tot.total?Math.round(tot.contact/tot.total*100):0;
          }
          const earlyAvg=avgContact(earlyGames);
          const recentAvg=avgContact(recentGames);
          const diff=recentAvg-earlyAvg;
          const assessEl=document.createElement('div');
          assessEl.style.cssText='margin-top:6px;padding:8px;border-radius:6px;font-size:9px;font-weight:700;'
            +'background:'+(diff>5?'#fff1f0':diff>0?'#fffbeb':'#f0fff4')+';'
            +'border:1px solid '+(diff>5?'#fca5a5':diff>0?'#fde68a':'#86efac')+';';
          assessEl.innerHTML='<span style="color:#0c4a6e;">ML ASSESSMENT: </span>'
            +'<span style="color:'+(diff>5?'#991b1b':diff>0?'#92400e':'#166534')+'">'
            +(diff>5?'⚠ Contact rising significantly (+'+diff+'%) — ML batter is adapting effectively':
              diff>0?'→ Contact rising slightly (+'+diff+'%) — ML batter beginning to adapt':
              '✓ Contact stable or decreasing ('+diff+'%) — pitcher is adjusting well')
            +'</span>';
          careerTab.appendChild(assessEl);
        }
      } else {
        const noContactMsg=document.createElement('div');
        noContactMsg.style.cssText='font-size:9px;color:#475569;padding:8px;text-align:center;';
        noContactMsg.textContent='Play more games with the latest version to see contact trend data.';
        careerTab.appendChild(noContactMsg);
      }
      // Stage C — Pitch analysis
      // Career pitch mix
      cLabel('CAREER PITCH MIX');
      const careerPitchMix={};
      allGames.forEach(function(g){
        Object.entries(g.pitchMix||{}).forEach(function(e){
          careerPitchMix[e[0]]=(careerPitchMix[e[0]]||0)+e[1];
        });
      });
      const cPitchTotal=Object.values(careerPitchMix).reduce(function(a,b){return a+b;},0)||1;
      const cPitchColors={'4FB':'#dc2626','2FB':'#ea580c','CB':'#2563eb','SL':'#9333ea',
        'CH':'#16a34a','CT':'#ca8a04','SP':'#0891b2','SK':'#e11d48',
        'FK':'#7c3aed','SCR':'#db2777','EPH':'#334155','SLV':'#6d28d9',
        'SWP':'#059669','KN':'#334155','KC':'#4f46e5'};
      Object.entries(careerPitchMix).sort(function(a,b){return b[1]-a[1];}).forEach(function(e){
        const pk=e[0],cnt=e[1];
        const pct=Math.round(cnt/cPitchTotal*100);
        const row=document.createElement('div');
        row.style.cssText='display:flex;align-items:center;gap:6px;margin-bottom:5px;';
        const lbl=document.createElement('div');
        lbl.style.cssText='font-size:9px;color:#0c4a6e;width:40px;flex-shrink:0;font-weight:700;';
        lbl.textContent=pk;
        const bar=document.createElement('div');
        bar.style.cssText='flex:1;background:#bae6fd;border-radius:2px;height:14px;';
        const fill=document.createElement('div');
        fill.style.cssText='height:100%;border-radius:2px;background:'+(cPitchColors[pk]||'#334155')+';width:'+pct+'%;';
        bar.appendChild(fill);
        const pctLbl=document.createElement('div');
        pctLbl.style.cssText='font-size:9px;color:#0c4a6e;width:48px;text-align:right;flex-shrink:0;font-weight:700;';
        pctLbl.textContent=cnt+' ('+pct+'%)';
        row.appendChild(lbl);row.appendChild(bar);row.appendChild(pctLbl);
        careerTab.appendChild(row);
      });
      // Career zone heat map
      cLabel('CAREER ZONE DISTRIBUTION');
      const careerZoneMap={};
      allGames.forEach(function(g){
        Object.entries(g.zoneMap||{}).forEach(function(e){
          careerZoneMap[e[0]]=(careerZoneMap[e[0]]||0)+e[1];
        });
      });
      const czLegend=document.createElement('div');
      czLegend.style.cssText='display:flex;gap:10px;margin-bottom:6px;font-size:8px;';
      [['#dc2626','IN ZONE'],['#d97706','EDGE'],['#2563eb','CHASE']].forEach(function(e){
        const item=document.createElement('div');
        item.style.cssText='display:flex;align-items:center;gap:3px;color:#0c4a6e;font-weight:700;';
        const dot=document.createElement('div');
        dot.style.cssText='width:8px;height:8px;border-radius:2px;background:'+e[0]+';';
        item.appendChild(dot);
        item.appendChild(document.createTextNode(e[1]));
        czLegend.appendChild(item);
      });
      careerTab.appendChild(czLegend);
      // Chase top
      const czChaseTop=document.createElement('div');
      czChaseTop.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:200px;margin:0 auto 2px auto;';
      ['CUR','CUM','CUL'].forEach(function(zk){
        const cnt=careerZoneMap[zk]||0;
        const cell=document.createElement('div');
        cell.style.cssText='height:22px;border-radius:3px;display:flex;align-items:center;'
          +'justify-content:center;font-size:8px;font-weight:700;'
          +'background:rgba(37,99,235,'+(cnt>0?0.6:0.08)+');'
          +'color:'+(cnt>0?'#1e3a8a':'#94a3b8')+';border:1px solid #bae6fd;';
        cell.textContent=cnt>0?cnt:'';
        czChaseTop.appendChild(cell);
      });
      careerTab.appendChild(czChaseTop);
      // Main zone grid with edges
      const czMidWrap=document.createElement('div');
      czMidWrap.style.cssText='display:flex;gap:2px;max-width:240px;margin:0 auto 2px auto;align-items:stretch;';
      const czLeft=document.createElement('div');
      const czLeftCnt=careerZoneMap['COUT']||0;
      czLeft.style.cssText='width:28px;border-radius:3px;display:flex;align-items:center;'
        +'justify-content:center;font-size:8px;font-weight:700;'
        +'background:rgba(37,99,235,'+(czLeftCnt>0?0.6:0.08)+');'
        +'color:'+(czLeftCnt>0?'#1e3a8a':'#94a3b8')+';border:1px solid #bae6fd;flex-shrink:0;';
      czLeft.textContent=czLeftCnt>0?czLeftCnt:'';
      czMidWrap.appendChild(czLeft);
      const czStrikeWrap=document.createElement('div');
      czStrikeWrap.style.cssText='flex:1;';
      // Edge top
      const czEdgeTop=document.createElement('div');
      czEdgeTop.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-bottom:2px;';
      ['TR-CRN','TOP-EDG','TL-CRN'].forEach(function(zk){
        const cnt=careerZoneMap[zk]||0;
        const cell=document.createElement('div');
        cell.style.cssText='height:18px;border-radius:2px;display:flex;align-items:center;'
          +'justify-content:center;font-size:7px;font-weight:700;'
          +'background:rgba(217,119,6,'+(cnt>0?0.7:0.08)+');'
          +'color:'+(cnt>0?'#7c2d12':'#94a3b8')+';border:1px solid #bae6fd;';
        cell.textContent=cnt>0?cnt:'';
        czEdgeTop.appendChild(cell);
      });
      czStrikeWrap.appendChild(czEdgeTop);
      const czMaxZone=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR'].map(function(z){return careerZoneMap[z]||0;}))||1;
      [['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']].forEach(function(row,ri){
        const rowWrap=document.createElement('div');
        rowWrap.style.cssText='display:flex;gap:2px;margin-bottom:2px;';
        const leftEdgeKey=ri===1?'RGT-EDG':null;
        const leftEdgeCell=document.createElement('div');
        const leftCnt=leftEdgeKey?(careerZoneMap[leftEdgeKey]||0):0;
        leftEdgeCell.style.cssText='width:18px;border-radius:2px;display:flex;align-items:center;'
          +'justify-content:center;font-size:7px;font-weight:700;flex-shrink:0;'
          +'background:rgba(217,119,6,'+(leftEdgeKey&&leftCnt>0?0.7:0.08)+');'
          +'color:'+(leftEdgeKey&&leftCnt>0?'#7c2d12':'#94a3b8')+';border:1px solid #bae6fd;';
        leftEdgeCell.textContent=leftEdgeKey&&leftCnt>0?leftCnt:'';
        rowWrap.appendChild(leftEdgeCell);
        const innerWrap=document.createElement('div');
        innerWrap.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;flex:1;';
        row.forEach(function(zk){
          const cnt=careerZoneMap[zk]||0;
          const intensity=cnt/czMaxZone;
          const cell=document.createElement('div');
          cell.style.cssText='height:32px;border-radius:2px;display:flex;align-items:center;'
            +'justify-content:center;font-size:9px;font-weight:700;'
            +'background:rgba(220,38,38,'+Math.max(0.06,intensity)+');'
            +'color:'+(intensity>0.4?'#fff':'#334155')+';border:1px solid #bae6fd;';
          cell.textContent=cnt>0?cnt:'';
          innerWrap.appendChild(cell);
        });
        rowWrap.appendChild(innerWrap);
        const rightEdgeKey=ri===1?'LFT-EDG':null;
        const rightEdgeCell=document.createElement('div');
        const rightCnt=rightEdgeKey?(careerZoneMap[rightEdgeKey]||0):0;
        rightEdgeCell.style.cssText='width:18px;border-radius:2px;display:flex;align-items:center;'
          +'justify-content:center;font-size:7px;font-weight:700;flex-shrink:0;'
          +'background:rgba(217,119,6,'+(rightEdgeKey&&rightCnt>0?0.7:0.08)+');'
          +'color:'+(rightEdgeKey&&rightCnt>0?'#7c2d12':'#94a3b8')+';border:1px solid #bae6fd;';
        rightEdgeCell.textContent=rightEdgeKey&&rightCnt>0?rightCnt:'';
        rowWrap.appendChild(rightEdgeCell);
        czStrikeWrap.appendChild(rowWrap);
      });
      const czEdgeBot=document.createElement('div');
      czEdgeBot.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-bottom:2px;';
      ['BR-CRN','BOT-EDG','BL-CRN'].forEach(function(zk){
        const cnt=careerZoneMap[zk]||0;
        const cell=document.createElement('div');
        cell.style.cssText='height:18px;border-radius:2px;display:flex;align-items:center;'
          +'justify-content:center;font-size:7px;font-weight:700;'
          +'background:rgba(217,119,6,'+(cnt>0?0.7:0.08)+');'
          +'color:'+(cnt>0?'#7c2d12':'#94a3b8')+';border:1px solid #bae6fd;';
        cell.textContent=cnt>0?cnt:'';
        czEdgeBot.appendChild(cell);
      });
      czStrikeWrap.appendChild(czEdgeBot);
      czMidWrap.appendChild(czStrikeWrap);
      const czRight=document.createElement('div');
      const czRightCnt=careerZoneMap['CIN']||0;
      czRight.style.cssText='width:28px;border-radius:3px;display:flex;align-items:center;'
        +'justify-content:center;font-size:8px;font-weight:700;'
        +'background:rgba(37,99,235,'+(czRightCnt>0?0.6:0.08)+');'
        +'color:'+(czRightCnt>0?'#1e3a8a':'#94a3b8')+';border:1px solid #bae6fd;flex-shrink:0;';
      czRight.textContent=czRightCnt>0?czRightCnt:'';
      czMidWrap.appendChild(czRight);
      careerTab.appendChild(czMidWrap);
      const czChaseBot=document.createElement('div');
      czChaseBot.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:200px;margin:0 auto 2px auto;';
      ['CLO-L','CLO-M','CLO-R'].forEach(function(zk){
        const cnt=careerZoneMap[zk]||0;
        const cell=document.createElement('div');
        cell.style.cssText='height:22px;border-radius:3px;display:flex;align-items:center;'
          +'justify-content:center;font-size:8px;font-weight:700;'
          +'background:rgba(37,99,235,'+(cnt>0?0.6:0.08)+');'
          +'color:'+(cnt>0?'#1e3a8a':'#94a3b8')+';border:1px solid #bae6fd;';
        cell.textContent=cnt>0?cnt:'';
        czChaseBot.appendChild(cell);
      });
      careerTab.appendChild(czChaseBot);
      // Strikeout pitch selection
      cLabel('STRIKEOUT PITCH SELECTION');
      const soByPitch={};
      allGames.forEach(function(g){
        Object.entries(g.outcomes||{}).forEach(function(e){
          const pk=e[0];
          const outcomeMap=e[1];
          if(outcomeMap['STRIKEOUT']){
            soByPitch[pk]=(soByPitch[pk]||0)+outcomeMap['STRIKEOUT'];
          }
        });
      });
      const soTotal=Object.values(soByPitch).reduce(function(a,b){return a+b;},0)||1;
      if(Object.keys(soByPitch).length===0){
        const noSO=document.createElement('div');
        noSO.style.cssText='font-size:9px;color:#475569;margin-bottom:8px;';
        noSO.textContent='No strikeout data yet.';
        careerTab.appendChild(noSO);
      } else {
        Object.entries(soByPitch).sort(function(a,b){return b[1]-a[1];}).forEach(function(e){
          const pk=e[0],cnt=e[1];
          const pct=Math.round(cnt/soTotal*100);
          const row=document.createElement('div');
          row.style.cssText='display:flex;align-items:center;gap:6px;margin-bottom:5px;';
          const lbl=document.createElement('div');
          lbl.style.cssText='font-size:9px;color:#0c4a6e;width:40px;flex-shrink:0;font-weight:700;';
          lbl.textContent=pk;
          const bar=document.createElement('div');
          bar.style.cssText='flex:1;background:#bae6fd;border-radius:2px;height:14px;';
          const fill=document.createElement('div');
          fill.style.cssText='height:100%;border-radius:2px;background:'+(cPitchColors[pk]||'#334155')+';width:'+pct+'%;';
          bar.appendChild(fill);
          const pctLbl=document.createElement('div');
          pctLbl.style.cssText='font-size:9px;color:#0c4a6e;width:60px;text-align:right;flex-shrink:0;font-weight:700;';
          pctLbl.textContent=cnt+' K ('+pct+'%)';
          row.appendChild(lbl);row.appendChild(bar);row.appendChild(pctLbl);
          careerTab.appendChild(row);
        });
      }
      // Stage D — Splits and breakdowns
      // vs LHB and vs RHB heat maps
      cLabel('VS LEFT-HANDED vs RIGHT-HANDED BATTERS');
      const handednessWrap=document.createElement('div');
      handednessWrap.style.cssText='display:flex;gap:16px;flex-wrap:wrap;justify-content:center;';
      // Aggregate vsLHB and vsRHB across all games
      const careerVsLHB={pitchMix:{},zoneMap:{},outcomes:{}};
      const careerVsRHB={pitchMix:{},zoneMap:{},outcomes:{}};
      allGames.forEach(function(g){
        ['pitchMix','zoneMap','outcomes'].forEach(function(key){
          Object.entries((g.vsLHB||{})[key]||{}).forEach(function(e){
            if(key==='outcomes'){
              if(!careerVsLHB.outcomes[e[0]]) careerVsLHB.outcomes[e[0]]=0;
              careerVsLHB.outcomes[e[0]]+=e[1];
            } else {
              careerVsLHB[key][e[0]]=(careerVsLHB[key][e[0]]||0)+e[1];
            }
          });
          Object.entries((g.vsRHB||{})[key]||{}).forEach(function(e){
            if(key==='outcomes'){
              if(!careerVsRHB.outcomes[e[0]]) careerVsRHB.outcomes[e[0]]=0;
              careerVsRHB.outcomes[e[0]]+=e[1];
            } else {
              careerVsRHB[key][e[0]]=(careerVsRHB[key][e[0]]||0)+e[1];
            }
          });
        });
      });
      function buildHandHeatMap(container,zoneData,title){
        const box=document.createElement('div');
        box.style.cssText='flex:1;min-width:140px;max-width:220px;';
        const ttl=document.createElement('div');
        ttl.style.cssText='font-size:10px;color:#0c4a6e;font-weight:700;'
          +'text-align:center;margin-bottom:4px;letter-spacing:1px;';
        ttl.textContent=title;
        box.appendChild(ttl);
        const maxZ=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR']
          .map(function(z){return zoneData[z]||0;}))||1;
        const grid=document.createElement('div');
        grid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;';
        [['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']].forEach(function(row){
          row.forEach(function(zk){
            const cnt=zoneData[zk]||0;
            const intensity=cnt/maxZ;
            const cell=document.createElement('div');
            cell.style.cssText='height:32px;border-radius:3px;display:flex;align-items:center;'
              +'justify-content:center;font-size:9px;font-weight:700;'
              +'background:rgba(220,38,38,'+Math.max(0.06,intensity)+');'
              +'color:'+(intensity>0.4?'#fff':'#334155')+';border:1px solid #bae6fd;';
            cell.textContent=cnt>0?cnt:'';
            grid.appendChild(cell);
          });
        });
        box.appendChild(grid);
        container.appendChild(box);
      }
      buildHandHeatMap(handednessWrap,careerVsLHB.zoneMap,'VS LHB');
      buildHandHeatMap(handednessWrap,careerVsRHB.zoneMap,'VS RHB');
      careerTab.appendChild(handednessWrap);
      // By batter type breakdown
      cLabel('BY BATTER TYPE');
      const careerVsBT={};
      allGames.forEach(function(g){
        Object.entries(g.vsBatterType||{}).forEach(function(e){
          const bt=e[0];
          if(!careerVsBT[bt]) careerVsBT[bt]={pitchMix:{},outcomes:{}};
          Object.entries(e[1].pitchMix||{}).forEach(function(pe){
            careerVsBT[bt].pitchMix[pe[0]]=(careerVsBT[bt].pitchMix[pe[0]]||0)+pe[1];
          });
          Object.entries(e[1].outcomes||{}).forEach(function(oe){
            careerVsBT[bt].outcomes[oe[0]]=(careerVsBT[bt].outcomes[oe[0]]||0)+oe[1];
          });
        });
      });
      const btNames={'GENERIC':'Generic','FREE_SWINGER':'Free Swinger','PATIENT':'Patient',
        'LOW_BALL':'Low Ball','HIGH_BALL':'High Ball','PULL':'Pull Hitter'};
      Object.entries(careerVsBT).forEach(function(e){
        const bt=e[0],btData=e[1];
        const btTotal=Object.values(btData.pitchMix).reduce(function(a,b){return a+b;},0)||1;
        const btKs=btData.outcomes['STRIKEOUT']||0;
        const btRow=document.createElement('div');
        btRow.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;'
          +'padding:8px;margin-bottom:8px;';
        const btHeader=document.createElement('div');
        btHeader.style.cssText='display:flex;justify-content:space-between;margin-bottom:6px;';
        const btName=document.createElement('div');
        btName.style.cssText='font-size:10px;color:#0c4a6e;font-weight:700;letter-spacing:1px;';
        btName.textContent=btNames[bt]||bt;
        const btKLabel=document.createElement('div');
        btKLabel.style.cssText='font-size:10px;color:#166534;font-weight:700;';
        btKLabel.textContent=btKs+' K';
        btHeader.appendChild(btName);
        btHeader.appendChild(btKLabel);
        btRow.appendChild(btHeader);
        // Top 3 pitches against this batter type
        Object.entries(btData.pitchMix).sort(function(a,b){return b[1]-a[1];})
          .slice(0,3).forEach(function(pe){
          const pk=pe[0],cnt=pe[1];
          const pct=Math.round(cnt/btTotal*100);
          const pRow=document.createElement('div');
          pRow.style.cssText='display:flex;align-items:center;gap:6px;margin-bottom:3px;';
          const pLbl=document.createElement('div');
          pLbl.style.cssText='font-size:9px;color:#0c4a6e;width:36px;flex-shrink:0;font-weight:700;';
          pLbl.textContent=pk;
          const pBar=document.createElement('div');
          pBar.style.cssText='flex:1;background:#bae6fd;border-radius:2px;height:10px;';
          const pFill=document.createElement('div');
          pFill.style.cssText='height:100%;border-radius:2px;background:'+(cPitchColors[pk]||'#334155')+';width:'+pct+'%;';
          pBar.appendChild(pFill);
          const pPct=document.createElement('div');
          pPct.style.cssText='font-size:9px;color:#0c4a6e;width:40px;text-align:right;flex-shrink:0;font-weight:700;';
          pPct.textContent=pct+'%';
          pRow.appendChild(pLbl);pRow.appendChild(pBar);pRow.appendChild(pPct);
          btRow.appendChild(pRow);
        });
        careerTab.appendChild(btRow);
      });
      // Home vs Away splits
      cLabel('HOME VS AWAY SPLITS');
      const homeGames=allGames.filter(function(g){return g.homeAway==='HOME';});
      const awayGames=allGames.filter(function(g){return g.homeAway==='AWAY';});
      const splitsGrid=document.createElement('div');
      splitsGrid.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;';
      function splitBox(title,games,color){
        const box=document.createElement('div');
        box.style.cssText='background:#f0f9ff;border:2px solid '+color+';border-radius:6px;padding:10px;';
        const ttl=document.createElement('div');
        ttl.style.cssText='font-size:11px;color:'+color+';font-weight:700;letter-spacing:2px;margin-bottom:8px;';
        ttl.textContent=title+' ('+games.length+' games)';
        box.appendChild(ttl);
        if(!games.length){
          const none=document.createElement('div');
          none.style.cssText='font-size:9px;color:#475569;';
          none.textContent='No data yet';
          box.appendChild(none);
          return box;
        }
        [
          ['K/game',gameAvg(games,'strikeouts').toFixed(1),'#166534'],
          ['BB/game',gameAvg(games,'walks').toFixed(1),'#991b1b'],
          ['H/game',gameAvg(games,'hits').toFixed(1),'#92400e'],
          ['R/game',gameAvg(games,'runsAllowed').toFixed(1),'#991b1b']
        ].forEach(function(stat){
          const row=document.createElement('div');
          row.style.cssText='display:flex;justify-content:space-between;margin-bottom:4px;';
          const l=document.createElement('div');
          l.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;';
          l.textContent=stat[0];
          const v=document.createElement('div');
          v.style.cssText='font-size:9px;color:'+stat[2]+';font-weight:700;';
          v.textContent=stat[1];
          row.appendChild(l);row.appendChild(v);
          box.appendChild(row);
        });
        return box;
      }
      splitsGrid.appendChild(splitBox('HOME',homeGames,'#166534'));
      splitsGrid.appendChild(splitBox('AWAY',awayGames,'#991b1b'));
      careerTab.appendChild(splitsGrid);
      // Career count tendencies
      cLabel('CAREER COUNT TENDENCIES');
      const careerCountTend={};
      allGames.forEach(function(g){
        Object.entries(g.countTendencies||{}).forEach(function(e){
          const ct=e[0];
          if(!careerCountTend[ct]) careerCountTend[ct]={};
          Object.entries(e[1]).forEach(function(pe){
            careerCountTend[ct][pe[0]]=(careerCountTend[ct][pe[0]]||0)+pe[1];
          });
        });
      });
      const keyCountsOrder=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-0','3-1','3-2'];
      keyCountsOrder.forEach(function(ct){
        const ctData=careerCountTend[ct];
        if(!ctData) return;
        const topPitch=Object.entries(ctData).sort(function(a,b){return b[1]-a[1];})[0];
        if(!topPitch) return;
        const total=Object.values(ctData).reduce(function(a,b){return a+b;},0)||1;
        const pct=Math.round(topPitch[1]/total*100);
        const row=document.createElement('div');
        row.style.cssText='display:flex;justify-content:space-between;align-items:center;'
          +'font-size:9px;margin-bottom:4px;padding:4px 0;border-bottom:1px solid #e0f2fe;';
        const l=document.createElement('div');
        l.style.cssText='color:#0c4a6e;font-weight:700;';
        l.textContent='COUNT '+ct;
        const r=document.createElement('div');
        r.style.cssText='color:'+(cPitchColors[topPitch[0]]||'#0c4a6e')+';font-weight:700;';
        r.textContent=topPitch[0]+' '+pct+'% ('+topPitch[1]+'x)';
        row.appendChild(l);row.appendChild(r);
        careerTab.appendChild(row);
      });
    }
      // First pitch location analysis — career
      const careerFPO={};
      allGames.forEach(function(g){
    Object.entries(g.firstPitchOutcomes||{}).forEach(function(e){
      const key=e[0];
      if(!careerFPO[key]) careerFPO[key]={strikes:0,total:0};
      careerFPO[key].strikes+=e[1].strikes||0;
      careerFPO[key].total+=e[1].total||0;
    });
      });
      const careerFPOFiltered=Object.entries(careerFPO)
        .filter(function(e){return e[1].total>=5;})
        .sort(function(a,b){
          const rateA=a[1].strikes/a[1].total;
          const rateB=b[1].strikes/b[1].total;
          return rateB-rateA;
        });
      if(careerFPOFiltered.length>0){
    cLabel('FIRST PITCH STRIKE RATE BY LOCATION');
    const fpCareerNote=document.createElement('div');
    fpCareerNote.style.cssText='font-size:8px;color:#475569;margin-bottom:8px;line-height:1.5;';
    fpCareerNote.textContent='Minimum 5 first pitches per location. Higher strike rate = better opener for that pitch+zone combo.';
    careerTab.appendChild(fpCareerNote);
    // Find best opener for comparison
    const bestRate=careerFPOFiltered[0]?careerFPOFiltered[0][1].strikes/careerFPOFiltered[0][1].total:1;
    careerFPOFiltered.forEach(function(e){
      const key=e[0],data=e[1];
      const rate=Math.round(data.strikes/data.total*100);
      const bestRatePct=Math.round(bestRate*100);
      const gap=bestRatePct-rate;
      const parts=key.split('→');
      const pk=parts[0],zk=parts[1]||'?';
      const row=document.createElement('div');
      row.style.cssText='margin-bottom:5px;padding:6px 8px;border-radius:6px;'
        +'background:'+(rate>=60?'#f0fff4':rate>=40?'#f0f9ff':'#fff1f0')+';'
        +'border:1px solid '+(rate>=60?'#86efac':rate>=40?'#7dd3fc':'#fca5a5')+';';
      // Bar
      const barWrap=document.createElement('div');
      barWrap.style.cssText='display:flex;align-items:center;gap:8px;margin-bottom:3px;';
      const pitchLabel=document.createElement('div');
      pitchLabel.style.cssText='font-size:9px;font-weight:700;color:#0c4a6e;width:80px;flex-shrink:0;';
      pitchLabel.textContent=pk+' → '+zk;
      const bar=document.createElement('div');
      bar.style.cssText='flex:1;background:#e0f2fe;border-radius:2px;height:10px;';
      const fill=document.createElement('div');
      fill.style.cssText='height:100%;border-radius:2px;width:'+rate+'%;'
        +'background:'+(rate>=60?'#166534':rate>=40?'#0891b2':'#991b1b')+';';
      bar.appendChild(fill);
      const pctLabel=document.createElement('div');
      pctLabel.style.cssText='font-size:9px;font-weight:700;width:36px;text-align:right;'
        +'color:'+(rate>=60?'#166534':rate>=40?'#0891b2':'#991b1b')+';';
      pctLabel.textContent=rate+'%';
      const countLabel=document.createElement('div');
      countLabel.style.cssText='font-size:8px;color:#475569;width:40px;text-align:right;';
      countLabel.textContent=data.strikes+'/'+data.total;
      barWrap.appendChild(pitchLabel);
      barWrap.appendChild(bar);
      barWrap.appendChild(pctLabel);
      barWrap.appendChild(countLabel);
      row.appendChild(barWrap);
      // Gap note
      if(gap>=20&&data.total>=5){
        const gapNote=document.createElement('div');
        gapNote.style.cssText='font-size:8px;color:#991b1b;font-weight:700;margin-top:2px;';
        gapNote.textContent='⚠ '+gap+'% lower than your best opener ('+careerFPOFiltered[0][0]+' at '+bestRatePct+'%)';
        row.appendChild(gapNote);
      } else if(rate>=60&&data.total>=5){
        const goodNote=document.createElement('div');
        goodNote.style.cssText='font-size:8px;color:#166534;font-weight:700;margin-top:2px;';
        goodNote.textContent='✓ Best opener — use this more to get ahead 0-1';
        row.appendChild(goodNote);
      }
      careerTab.appendChild(row);
    });
  }
  }catch(e){
    const err=document.createElement('div');
    err.style.cssText='padding:20px;color:#991b1b;font-size:11px;';
    err.textContent='Error loading career data: '+e.message;
    careerTab.appendChild(err);
  }
  // Career export button
  const careerExportBtn=document.createElement('button');
  careerExportBtn.style.cssText='width:100%;margin-top:16px;padding:10px;border-radius:6px;'
    +'border:1px solid #0c4a6e;background:#e0f2fe;color:#0c4a6e;'
    +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;cursor:pointer;';
  careerExportBtn.textContent='EXPORT CAREER REPORT TO PDF';
  careerExportBtn.onclick=function(){
    try{
      const raw=localStorage.getItem('pitchseq-game-history');
      const history=playerGamesFrom(raw); // ML part 1
      const exportData={
        tab:'career',
        games:history,
        scout:scoutCareerForExport(history), // ML part 5f
        mlWeights:window._mlWeights||null,
        profile:typeof getProfile==='function'?getProfile():null,
        generatedAt:Date.now()
      };
      localStorage.setItem('pitchseq-report-export',JSON.stringify(exportData));
      window.open('report.html?tab=career','_blank');
    }catch(e){alert('Could not export report.');}
  };
  tabContents['CAREER'].appendChild(careerExportBtn);

  // ── SEQUENCES TAB ──
  const seqTab=tabContents['SEQUENCES'];
  try{
    const seqRaw=localStorage.getItem('pitchseq-game-history');
    const seqGames=playerGamesFrom(seqRaw); // ML part 1
    if(seqGames.length<2){
      const seqMsg=document.createElement('div');
      seqMsg.style.cssText='padding:20px;text-align:center;font-size:11px;color:#334155;';
      seqMsg.textContent='Play at least 2 games to see sequence decision trees.';
      seqTab.appendChild(seqMsg);
    } else {
      // Color blind safe pitch colors
      const CBCOLORS={
        '4FB':'#0077BB','2FB':'#EE7733','SL':'#AA3377','CH':'#009988',
        'SP':'#CCBB44','CB':'#CC3311','CT':'#33BBEE','SK':'#EE3377',
        'SWP':'#88AA00','KN':'#BBBBBB','KC':'#6644AA','FK':'#994400',
        'SCR':'#004488','EPH':'#999933','SLV':'#DDAA33'
      };
      // Outcome colors
      const OUTCOLORS={
        'STRIKEOUT':'#166534','FOUL':'#ca8a04','FOUL (PULLED)':'#ca8a04',
        'FOUL (LATE)':'#ca8a04','FOUL (STRAIGHT BACK)':'#ca8a04',
        'BALL':'#64748b','CALLED BALL':'#64748b','CHECK SWING (BALL)':'#64748b',
        'SINGLE':'#991b1b','DOUBLE':'#991b1b','TRIPLE':'#991b1b','HOME RUN':'#991b1b',
        'CALLED STRIKE':'#166534','SWING & MISS':'#166534','CHECK SWING (STRIKE)':'#166534',
        'GROUND OUT':'#1d4ed8','POP FLY':'#1d4ed8'
      };
      // Aggregate countTendencies, countOutcomes, countSequences, countPitchZoneOutcomes across all games
      const aggCT={},aggCO={},aggCS={},aggCPZO={};
      seqGames.forEach(function(g){
        // Count tendencies
        Object.entries(g.countTendencies||{}).forEach(function(e){
          const ct=e[0];
          if(!aggCT[ct]) aggCT[ct]={};
          Object.entries(e[1]).forEach(function(pe){
            aggCT[ct][pe[0]]=(aggCT[ct][pe[0]]||0)+pe[1];
          });
        });
        // Count outcomes
        Object.entries(g.countOutcomes||{}).forEach(function(e){
          const ct=e[0];
          if(!aggCO[ct]) aggCO[ct]={};
          Object.entries(e[1]).forEach(function(oe){
            aggCO[ct][oe[0]]=(aggCO[ct][oe[0]]||0)+oe[1];
          });
        });
        // Count pitch zone outcomes
        Object.entries(g.countPitchZoneOutcomes||{}).forEach(function(e){
          const ct=e[0];
          if(!aggCPZO[ct]) aggCPZO[ct]={};
          Object.entries(e[1]).forEach(function(pe){
            const pk=pe[0];
            if(!aggCPZO[ct][pk]) aggCPZO[ct][pk]={};
            Object.entries(pe[1]).forEach(function(oe){
              const outcome=oe[0];
              if(!aggCPZO[ct][pk][outcome]) aggCPZO[ct][pk][outcome]={};
              Object.entries(oe[1]).forEach(function(ze){
                aggCPZO[ct][pk][outcome][ze[0]]=(aggCPZO[ct][pk][outcome][ze[0]]||0)+ze[1];
              });
            });
          });
        });
        // Count sequences
        Object.entries(g.countSequences||{}).forEach(function(e){
          const ct=e[0];
          if(!aggCS[ct]) aggCS[ct]={};
          Object.entries(e[1]).forEach(function(pe){
            const pk=pe[0];
            if(!aggCS[ct][pk]) aggCS[ct][pk]={};
            Object.entries(pe[1]).forEach(function(oe){
              const outcome=oe[0];
              if(!aggCS[ct][pk][outcome]) aggCS[ct][pk][outcome]={};
              Object.entries(oe[1]).forEach(function(ne){
                aggCS[ct][pk][outcome][ne[0]]=(aggCS[ct][pk][outcome][ne[0]]||0)+ne[1];
              });
            });
          });
        });
      });
      // Section header
      const seqHdr=document.createElement('div');
      seqHdr.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
        +'color:#0c4a6e;letter-spacing:2px;margin-bottom:4px;';
      seqHdr.textContent='PITCH SEQUENCE DECISION TREES';
      seqTab.appendChild(seqHdr);
      const seqSubHdr=document.createElement('div');
      seqSubHdr.style.cssText='font-size:9px;color:#475569;margin-bottom:12px;line-height:1.5;';
      seqSubHdr.textContent='Select a count to see your pitch selection patterns, outcomes and continuations. Career data across '+seqGames.length+' games.';
      seqTab.appendChild(seqSubHdr);
      // Count selector
      const allCounts=['0-0','0-1','0-2','1-0','1-1','1-2','2-0','2-1','2-2','3-0','3-1','3-2'];
      const countGoalMap={
        '0-0':'GET AHEAD','1-0':'HITTER COUNT','2-0':'HITTER COUNT','3-0':'HITTER COUNT',
        '0-1':'STAY AHEAD','1-1':'EVEN','2-1':'EVEN',
        '0-2':'FINISH','1-2':'FINISH','2-2':'FINISH','3-2':'FINISH',
        '3-1':'HITTER COUNT'
      };
      const countGoalColors={
        'GET AHEAD':'#0891b2','HITTER COUNT':'#991b1b',
        'EVEN':'#ca8a04','STAY AHEAD':'#166534','FINISH':'#7c3aed'
      };
      const selectorWrap=document.createElement('div');
      selectorWrap.style.cssText='display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px;';
      // Tree container
      const treeContainer=document.createElement('div');
      treeContainer.style.cssText='width:100%;min-height:300px;';
      // Build SVG tree for a given count
      function buildDecisionTree(ct){
        treeContainer.innerHTML='';
        const ctData=aggCT[ct]||{};
        const ctOutcomes=aggCO[ct]||{};
        const ctSeq=aggCS[ct]||{};
        const totalFromCount=Object.values(ctData).reduce(function(a,b){return a+b;},0);
        if(totalFromCount===0){
          treeContainer.innerHTML='<div style="padding:20px;text-align:center;font-size:9px;color:#475569;">No pitches thrown from '+ct+' count yet.</div>';
          return;
        }
        // Get top 4 pitch types
        const topPitches=Object.entries(ctData)
          .sort(function(a,b){return b[1]-a[1];})
          .slice(0,4);
        // Count goal
        const goal=countGoalMap[ct]||'';
        const goalColor=countGoalColors[goal]||'#0c4a6e';
        // SVG dimensions
        const svgW=Math.max(800,topPitches.length*220);
        const svgH=520;
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 '+svgW+' '+svgH);
        svg.setAttribute('width','100%');
        svg.style.cssText='max-width:100%;font-family:DM Mono,monospace;';
        // Root node
        const rootX=svgW/2,rootY=60,rootR=40;
        // Root circle
        const rootCircle=document.createElementNS('http://www.w3.org/2000/svg','circle');
        rootCircle.setAttribute('cx',rootX);
        rootCircle.setAttribute('cy',rootY);
        rootCircle.setAttribute('r',rootR);
        rootCircle.setAttribute('fill','#0c4a6e');
        rootCircle.setAttribute('stroke','#bae6fd');
        rootCircle.setAttribute('stroke-width','2');
        svg.appendChild(rootCircle);
        // Root text
        function svgText(x,y,text,size,color,weight){
          const t=document.createElementNS('http://www.w3.org/2000/svg','text');
          t.setAttribute('x',x);t.setAttribute('y',y);
          t.setAttribute('text-anchor','middle');
          t.setAttribute('font-size',size||10);
          t.setAttribute('fill',color||'#fff');
          t.setAttribute('font-weight',weight||'700');
          t.setAttribute('font-family','DM Mono,monospace');
          t.textContent=text;
          return t;
        }
        svg.appendChild(svgText(rootX,rootY-8,ct,14,'#fff','700'));
        svg.appendChild(svgText(rootX,rootY+6,'COUNT',8,'#bae6fd','400'));
        svg.appendChild(svgText(rootX,rootY+18,totalFromCount+' pitches',7,'#93c5fd','400'));
        // Goal badge
        const goalRect=document.createElementNS('http://www.w3.org/2000/svg','rect');
        goalRect.setAttribute('x',rootX-45);goalRect.setAttribute('y',rootY+rootR+4);
        goalRect.setAttribute('width',90);goalRect.setAttribute('height',16);
        goalRect.setAttribute('rx',4);goalRect.setAttribute('fill',goalColor);
        svg.appendChild(goalRect);
        svg.appendChild(svgText(rootX,rootY+rootR+15,goal,7,'#fff','700'));
        // Pitch nodes (level 2)
        const pitchY=200;
        const spacing=svgW/(topPitches.length+1);
        topPitches.forEach(function(pe,pi){
          const pk=pe[0],cnt=pe[1];
          const pct=Math.round(cnt/totalFromCount*100);
          const px=spacing*(pi+1);
          const pr=Math.max(22,Math.min(38,pct/2+18));
          const pColor=CBCOLORS[pk]||'#334155';
          // Line from root to pitch
          const line=document.createElementNS('http://www.w3.org/2000/svg','line');
          line.setAttribute('x1',rootX);line.setAttribute('y1',rootY+rootR);
          line.setAttribute('x2',px);line.setAttribute('y2',pitchY-pr);
          line.setAttribute('stroke','#bae6fd');line.setAttribute('stroke-width','1.5');
          line.setAttribute('stroke-dasharray','4,2');
          svg.appendChild(line);
          // Pitch circle
          const pCircle=document.createElementNS('http://www.w3.org/2000/svg','circle');
          pCircle.setAttribute('cx',px);pCircle.setAttribute('cy',pitchY);
          pCircle.setAttribute('r',pr);
          pCircle.setAttribute('fill',pColor);
          pCircle.setAttribute('stroke','#fff');
          pCircle.setAttribute('stroke-width','1.5');
          svg.appendChild(pCircle);
          svg.appendChild(svgText(px,pitchY-6,pk,11,'#fff','700'));
          svg.appendChild(svgText(px,pitchY+8,pct+'%',9,'rgba(255,255,255,0.85)','400'));
          // Outcome nodes (level 3)
          const pitchOutcomes=ctSeq[pk]||{};
          // Build outcome data from countOutcomes (works even without countSequences)
          const ctOutcomeData=aggCO[ct]||{};
          const pitchTotal=ctData[pk]||0;
          const ctTotal=Object.values(ctData).reduce(function(a,b){return a+b;},0)||1;
          const pitchFraction=pitchTotal/ctTotal;
          // Estimate per-pitch outcomes proportionally from count outcomes
          const pitchOutcomeData={};
          Object.entries(ctOutcomeData).forEach(function(e){
            pitchOutcomeData[e[0]]=Math.round(e[1]*pitchFraction);
          });
          // Override with countSequences data if available
          const pitchSeqOutcomes=ctSeq[pk]||{};
          if(Object.keys(pitchSeqOutcomes).length>0){
            Object.entries(pitchSeqOutcomes).forEach(function(oe){
              const outcome=oe[0];
              const total=Object.values(oe[1]).reduce(function(a,b){return a+b;},0);
              pitchOutcomeData[outcome]=(pitchOutcomeData[outcome]||0)+total;
            });
          }
          // Group outcomes into K, FOUL, BALL, HIT, PLAY
          const grouped={K:0,FOUL:0,BALL:0,HIT:0,PLAY:0};
          Object.entries(pitchOutcomeData).forEach(function(e){
            const o=e[0],v=e[1];
            if(o==='STRIKEOUT'||o==='CALLED STRIKE'||o==='SWING & MISS'||o==='CHECK SWING (STRIKE)') grouped.K+=v;
            else if(o.startsWith('FOUL')||o==='CHECK SWING (BALL)') grouped.FOUL+=v;
            else if(o==='BALL'||o==='CALLED BALL') grouped.BALL+=v;
            else if(o==='SINGLE'||o==='DOUBLE'||o==='TRIPLE'||o==='HOME RUN') grouped.HIT+=v;
            else if(o==='GROUND OUT'||o==='POP FLY') grouped.PLAY+=v;
          });
          const groupTotal=Object.values(grouped).reduce(function(a,b){return a+b;},0)||1;
          const outcomeY=360;
          // Two-strike counts can produce strikeouts; others produce strikes only
          const twoStrikeCounts=['0-2','1-2','2-2','3-2'];
          const isFinishCount=twoStrikeCounts.includes(ct);
          const kLabel=isFinishCount?'K':'S';
          const kFullLabel=isFinishCount?'Strikeout':'Strike';
          const outcomeLabels={K:kLabel,FOUL:'F',BALL:'B',HIT:'H',PLAY:'P'};
          const outcomeColors={K:'#166534',FOUL:'#ca8a04',BALL:'#64748b',HIT:'#991b1b',PLAY:'#1d4ed8'};
          const activeOutcomes=Object.entries(grouped).filter(function(e){return e[1]>0;});
          const oSpacing=38;
          const oStartX=px-(activeOutcomes.length-1)*oSpacing/2;
          activeOutcomes.forEach(function(oe,oi){
            const oType=oe[0],oCount=oe[1];
            const oPct=Math.round(oCount/groupTotal*100);
            const ox=oStartX+oi*oSpacing;
            const oColor=outcomeColors[oType]||'#334155';
            // Line from pitch to outcome
            const oLine=document.createElementNS('http://www.w3.org/2000/svg','line');
            oLine.setAttribute('x1',px);oLine.setAttribute('y1',pitchY+pr);
            oLine.setAttribute('x2',ox);oLine.setAttribute('y2',outcomeY-16);
            oLine.setAttribute('stroke',oColor);oLine.setAttribute('stroke-width','1');
            oLine.setAttribute('opacity','0.5');
            svg.appendChild(oLine);
            // Draw outcome shape based on type
            const shapeSize=12;
            if(oType==='K'){
              // 5-pointed star
              const starPoints=[];
              for(let si=0;si<10;si++){
                const angle=(si*Math.PI/5)-Math.PI/2;
                const r=si%2===0?shapeSize:shapeSize*0.45;
                starPoints.push((ox+r*Math.cos(angle)).toFixed(1)+','+(outcomeY+r*Math.sin(angle)).toFixed(1));
              }
              const star=document.createElementNS('http://www.w3.org/2000/svg','polygon');
              star.setAttribute('points',starPoints.join(' '));
              star.setAttribute('fill',oColor);star.setAttribute('stroke','#fff');
              star.setAttribute('stroke-width','1');
              svg.appendChild(star);
            } else if(oType==='FOUL'){
              // Diamond (rotated square)
              const diamond=document.createElementNS('http://www.w3.org/2000/svg','polygon');
              diamond.setAttribute('points',
                ox+','+(outcomeY-shapeSize)+' '+
                (ox+shapeSize)+','+outcomeY+' '+
                ox+','+(outcomeY+shapeSize)+' '+
                (ox-shapeSize)+','+outcomeY);
              diamond.setAttribute('fill',oColor);diamond.setAttribute('stroke','#fff');
              diamond.setAttribute('stroke-width','1');
              svg.appendChild(diamond);
            } else if(oType==='BALL'){
              // Circle
              const ballC=document.createElementNS('http://www.w3.org/2000/svg','circle');
              ballC.setAttribute('cx',ox);ballC.setAttribute('cy',outcomeY);
              ballC.setAttribute('r',shapeSize);
              ballC.setAttribute('fill',oColor);ballC.setAttribute('stroke','#fff');
              ballC.setAttribute('stroke-width','1');
              svg.appendChild(ballC);
            } else if(oType==='HIT'){
              // Triangle
              const tri=document.createElementNS('http://www.w3.org/2000/svg','polygon');
              tri.setAttribute('points',
                ox+','+(outcomeY-shapeSize)+' '+
                (ox+shapeSize)+','+(outcomeY+shapeSize)+' '+
                (ox-shapeSize)+','+(outcomeY+shapeSize));
              tri.setAttribute('fill',oColor);tri.setAttribute('stroke','#fff');
              tri.setAttribute('stroke-width','1');
              svg.appendChild(tri);
            } else if(oType==='PLAY'){
              // Rounded square
              const sq=document.createElementNS('http://www.w3.org/2000/svg','rect');
              sq.setAttribute('x',ox-shapeSize);sq.setAttribute('y',outcomeY-shapeSize);
              sq.setAttribute('width',shapeSize*2);sq.setAttribute('height',shapeSize*2);
              sq.setAttribute('rx',4);
              sq.setAttribute('fill',oColor);sq.setAttribute('stroke','#fff');
              sq.setAttribute('stroke-width','1');
              svg.appendChild(sq);
            }
            // Percentage label above shape
            svg.appendChild(svgText(ox,outcomeY-shapeSize-4,oPct+'%',8,'#334155','600'));
            // Invisible click target over shape
            const clickTarget=document.createElementNS('http://www.w3.org/2000/svg','circle');
            clickTarget.setAttribute('cx',ox);clickTarget.setAttribute('cy',outcomeY);
            clickTarget.setAttribute('r',shapeSize+6);
            clickTarget.setAttribute('fill','transparent');
            clickTarget.setAttribute('cursor','pointer');
            clickTarget.setAttribute('title',oType);
            // Capture variables for closure
            (function(capturedPk,capturedOType,capturedCt,capturedOColor){
              clickTarget.addEventListener('click',function(){
                showOutcomeHeatMap(capturedPk,capturedOType,capturedCt,
                  capturedOColor,aggCPZO,isFinishCount,totalFromCount);
              });
            })(pk,oType,ct,oColor);
            svg.appendChild(clickTarget);
            // Level 3 — continuation after foul if predictable
            if(oType==='FOUL'&&oCount>3){
              const foulSeqs=pitchOutcomes['FOUL (STRAIGHT BACK)']||
                pitchOutcomes['FOUL (PULLED)']||pitchOutcomes['FOUL (LATE)']||{};
              const foulTotal=Object.values(foulSeqs).reduce(function(a,b){return a+b;},0)||1;
              const topNext=Object.entries(foulSeqs).sort(function(a,b){return b[1]-a[1];})[0];
              if(topNext&&topNext[1]/foulTotal>=0.60){
                // Show level 3 — predictable continuation
                const l3x=ox,l3y=outcomeY+50;
                const l3Line=document.createElementNS('http://www.w3.org/2000/svg','line');
                l3Line.setAttribute('x1',ox);l3Line.setAttribute('y1',outcomeY+14);
                l3Line.setAttribute('x2',l3x);l3Line.setAttribute('y2',l3y-8);
                l3Line.setAttribute('stroke','#f59e0b');l3Line.setAttribute('stroke-width','1.5');
                l3Line.setAttribute('stroke-dasharray','3,2');
                svg.appendChild(l3Line);
                const l3Rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
                l3Rect.setAttribute('x',l3x-28);l3Rect.setAttribute('y',l3y-8);
                l3Rect.setAttribute('width',56);l3Rect.setAttribute('height',20);
                l3Rect.setAttribute('rx',4);l3Rect.setAttribute('fill','#fef3c7');
                l3Rect.setAttribute('stroke','#f59e0b');l3Rect.setAttribute('stroke-width','1');
                svg.appendChild(l3Rect);
                svg.appendChild(svgText(l3x,l3y+6,
                  topNext[0]+' '+Math.round(topNext[1]/foulTotal*100)+'%',
                  6,'#92400e','700'));
              }
            }
          });
        });
        // Legend
        // Legend — top right vertical stack
        const twoStrikeCountsLegend=['0-2','1-2','2-2','3-2'];
        const isFinishLegend=twoStrikeCountsLegend.includes(ct);
        const legendItems=[
          {label:isFinishLegend?'Strikeout':'Strike',color:'#166534',type:'K'},
          {label:'Foul',color:'#ca8a04',type:'FOUL'},
          {label:'Ball',color:'#64748b',type:'BALL'},
          {label:'Hit',color:'#991b1b',type:'HIT'},
          {label:'In Play',color:'#1d4ed8',type:'PLAY'}
        ];
        const legendX=svgW-120;
        const legendStartY=20;
        const legendRowH=22;
        // Legend background box
        const legendBg=document.createElementNS('http://www.w3.org/2000/svg','rect');
        legendBg.setAttribute('x',legendX-8);
        legendBg.setAttribute('y',legendStartY-12);
        legendBg.setAttribute('width',118);
        legendBg.setAttribute('height',legendItems.length*legendRowH+10);
        legendBg.setAttribute('rx',6);
        legendBg.setAttribute('fill','#f0f9ff');
        legendBg.setAttribute('stroke','#bae6fd');
        legendBg.setAttribute('stroke-width','1');
        svg.appendChild(legendBg);
        // LEGEND title
        const lgTitle=document.createElementNS('http://www.w3.org/2000/svg','text');
        lgTitle.setAttribute('x',legendX-2);
        lgTitle.setAttribute('y',legendStartY-2);
        lgTitle.setAttribute('text-anchor','start');
        lgTitle.setAttribute('font-size',7);
        lgTitle.setAttribute('fill','#5a8aaa');
        lgTitle.setAttribute('font-weight','700');
        lgTitle.setAttribute('font-family','DM Mono,monospace');
        lgTitle.textContent='LEGEND';
        svg.appendChild(lgTitle);
        legendItems.forEach(function(item,i){
          const ly=legendStartY+10+i*legendRowH;
          // Draw shape matching outcome type
          const sx=legendX+8,sy=ly,ss=6;
          if(item.type==='K'){
            const sp=[];
            for(let si=0;si<10;si++){
              const a=(si*Math.PI/5)-Math.PI/2;
              const r=si%2===0?ss:ss*0.45;
              sp.push((sx+r*Math.cos(a)).toFixed(1)+','+(sy+r*Math.sin(a)).toFixed(1));
            }
            const star=document.createElementNS('http://www.w3.org/2000/svg','polygon');
            star.setAttribute('points',sp.join(' '));
            star.setAttribute('fill',item.color);
            svg.appendChild(star);
          } else if(item.type==='FOUL'){
            const d=document.createElementNS('http://www.w3.org/2000/svg','polygon');
            d.setAttribute('points',sx+','+(sy-ss)+' '+(sx+ss)+','+sy+' '+sx+','+(sy+ss)+' '+(sx-ss)+','+sy);
            d.setAttribute('fill',item.color);svg.appendChild(d);
          } else if(item.type==='BALL'){
            const c=document.createElementNS('http://www.w3.org/2000/svg','circle');
            c.setAttribute('cx',sx);c.setAttribute('cy',sy);c.setAttribute('r',ss);
            c.setAttribute('fill',item.color);svg.appendChild(c);
          } else if(item.type==='HIT'){
            const t=document.createElementNS('http://www.w3.org/2000/svg','polygon');
            t.setAttribute('points',sx+','+(sy-ss)+' '+(sx+ss)+','+(sy+ss)+' '+(sx-ss)+','+(sy+ss));
            t.setAttribute('fill',item.color);svg.appendChild(t);
          } else {
            const sq=document.createElementNS('http://www.w3.org/2000/svg','rect');
            sq.setAttribute('x',sx-ss);sq.setAttribute('y',sy-ss);
            sq.setAttribute('width',ss*2);sq.setAttribute('height',ss*2);
            sq.setAttribute('rx',2);sq.setAttribute('fill',item.color);svg.appendChild(sq);
          }
          // Label — left aligned, starts after dot
          const lText=document.createElementNS('http://www.w3.org/2000/svg','text');
          lText.setAttribute('x',legendX+20);
          lText.setAttribute('y',ly+4);
          lText.setAttribute('text-anchor','start');
          lText.setAttribute('font-size',10);
          lText.setAttribute('fill',item.color);
          lText.setAttribute('font-weight','700');
          lText.setAttribute('font-family','DM Mono,monospace');
          lText.textContent=item.label;
          svg.appendChild(lText);
        });
        treeContainer.appendChild(svg);
      }
      // ── Outcome heat map popup ──
      function showOutcomeHeatMap(pk,oType,ct,oColor,cpzo,isFinish,totalFromCount){
        const existing=document.getElementById('seq-heatmap-popup');
        if(existing) existing.remove();
        const overlay=document.createElement('div');
        overlay.id='seq-heatmap-popup';
        overlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
          +'z-index:11000;background:rgba(0,0,0,0.7);display:flex;'
          +'align-items:center;justify-content:center;';
        const card=document.createElement('div');
        card.style.cssText='background:#fff;border-radius:12px;padding:20px;'
          +'max-width:360px;width:90%;border:2px solid '+oColor+';';
        // Header
        const hdr=document.createElement('div');
        hdr.style.cssText='display:flex;justify-content:space-between;align-items:center;'
          +'margin-bottom:12px;';
        const typeNames={K:isFinish?'STRIKEOUT':'STRIKE',FOUL:'FOUL',BALL:'BALL',HIT:'HIT',PLAY:'IN PLAY'};
        const title=document.createElement('div');
        title.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
          +'color:'+oColor+';letter-spacing:2px;';
        title.textContent=pk+' → '+typeNames[oType]+' in '+ct+' COUNT';
        const closeBtn=document.createElement('button');
        closeBtn.style.cssText='background:transparent;border:1px solid #bae6fd;'
          +'color:#0c4a6e;padding:3px 8px;border-radius:4px;cursor:pointer;'
          +'font-family:\'DM Mono\',monospace;font-size:9px;';
        closeBtn.textContent='CLOSE';
        closeBtn.onclick=function(){overlay.remove();};
        hdr.appendChild(title);hdr.appendChild(closeBtn);
        card.appendChild(hdr);
        // Check data availability
        const zoneData=cpzo[ct]&&cpzo[ct][pk]?
          cpzo[ct][pk][Object.keys(cpzo[ct][pk]).find(function(o){
            if(oType==='K') return o==='STRIKEOUT'||o==='CALLED STRIKE'||o==='SWING & MISS'||o==='CHECK SWING (STRIKE)';
            if(oType==='FOUL') return o.startsWith('FOUL')||o==='CHECK SWING (BALL)';
            if(oType==='BALL') return o==='BALL'||o==='CALLED BALL';
            if(oType==='HIT') return o==='SINGLE'||o==='DOUBLE'||o==='TRIPLE'||o==='HOME RUN';
            if(oType==='PLAY') return o==='GROUND OUT'||o==='POP FLY';
            return false;
          })||'']||null:null;
        // Aggregate all matching outcomes
        const aggZones={};
        let hasData=false;
        if(cpzo[ct]&&cpzo[ct][pk]){
          Object.entries(cpzo[ct][pk]).forEach(function(e){
            const outcome=e[0];
            let matches=false;
            if(oType==='K'&&(outcome==='STRIKEOUT'||outcome==='CALLED STRIKE'||outcome==='SWING & MISS'||outcome==='CHECK SWING (STRIKE)')) matches=true;
            if(oType==='FOUL'&&(outcome.startsWith('FOUL')||outcome==='CHECK SWING (BALL)')) matches=true;
            if(oType==='BALL'&&(outcome==='BALL'||outcome==='CALLED BALL')) matches=true;
            if(oType==='HIT'&&(outcome==='SINGLE'||outcome==='DOUBLE'||outcome==='TRIPLE'||outcome==='HOME RUN')) matches=true;
            if(oType==='PLAY'&&(outcome==='GROUND OUT'||outcome==='POP FLY')) matches=true;
            if(matches){
              hasData=true;
              Object.entries(e[1]).forEach(function(ze){
                aggZones[ze[0]]=(aggZones[ze[0]]||0)+ze[1];
              });
            }
          });
        }
        if(!hasData){
          const noData=document.createElement('div');
          noData.style.cssText='font-size:10px;color:#475569;text-align:center;padding:20px;';
          noData.textContent='No zone data yet for this outcome. Play more games to populate.';
          card.appendChild(noData);
          overlay.appendChild(card);
          document.body.appendChild(overlay);
          overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
          return;
        }
        const total=Object.values(aggZones).reduce(function(a,b){return a+b;},0)||1;
        // Summary stats
        const statsEl=document.createElement('div');
        statsEl.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;margin-bottom:10px;';
        statsEl.textContent=total+' pitches — zone distribution (catcher\'s POV)';
        card.appendChild(statsEl);
        // Zone heat map label
        const zmLabel=document.createElement('div');
        zmLabel.style.cssText='font-size:8px;color:#5a8aaa;margin-bottom:6px;letter-spacing:1px;';
        zmLabel.textContent='ZONE HEAT MAP';
        card.appendChild(zmLabel);
        // Build full heat map (inner + edge + chase)
        function heatCell(cnt,maxV,bg){
          const intensity=maxV>0?cnt/maxV:0;
          const cell=document.createElement('div');
          cell.style.cssText='height:28px;border-radius:3px;display:flex;align-items:center;'
            +'justify-content:center;font-size:9px;font-weight:700;border:0.5px solid #e0f2fe;'
            +'background:'+bg.replace('X',Math.max(0.06,intensity).toFixed(2))+';'
            +'color:'+(intensity>0.4?'#fff':'#334155')+';';
          cell.textContent=cnt>0?cnt:'';
          return cell;
        }
        // Chase top
        const chaseTopWrap=document.createElement('div');
        chaseTopWrap.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:200px;margin:0 auto 2px auto;';
        const czMax=Math.max.apply(null,Object.values(aggZones))||1;
        ['CUR','CUM','CUL'].forEach(function(zk){
          chaseTopWrap.appendChild(heatCell(aggZones[zk]||0,czMax,'rgba(59,130,246,X)'));
        });
        card.appendChild(chaseTopWrap);
        // Middle section
        const midWrap=document.createElement('div');
        midWrap.style.cssText='display:flex;gap:2px;max-width:240px;margin:0 auto 2px auto;';
        // Left chase
        const lChase=document.createElement('div');
        lChase.style.cssText='width:24px;border-radius:3px;display:flex;align-items:center;'
          +'justify-content:center;font-size:8px;font-weight:700;border:0.5px solid #e0f2fe;'
          +'background:rgba(59,130,246,'+Math.max(0.06,(aggZones['COUT']||0)/czMax).toFixed(2)+');'
          +'color:'+((aggZones['COUT']||0)/czMax>0.4?'#fff':'#334155')+';flex-shrink:0;';
        lChase.textContent=aggZones['COUT']||'';
        midWrap.appendChild(lChase);
        // Strike zone with edges
        const szWrap=document.createElement('div');
        szWrap.style.cssText='flex:1;';
        // Edge top
        const edgeTop=document.createElement('div');
        edgeTop.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-bottom:2px;';
        ['TR-CRN','TOP-EDG','TL-CRN'].forEach(function(zk){
          const cell=document.createElement('div');
          const cnt=aggZones[zk]||0;
          const intensity=cnt/czMax;
          cell.style.cssText='height:18px;border-radius:2px;display:flex;align-items:center;'
            +'justify-content:center;font-size:7px;font-weight:700;border:0.5px solid #e0f2fe;'
            +'background:rgba(217,119,6,'+Math.max(0.06,intensity).toFixed(2)+');'
            +'color:'+(intensity>0.4?'#fff':'#334155')+';';
          cell.textContent=cnt>0?cnt:'';
          edgeTop.appendChild(cell);
        });
        szWrap.appendChild(edgeTop);
        // Inner zones with side edges
        const innerMax=Math.max.apply(null,['TL','TM','TR','ML','MM','MR','BL','BM','BR'].map(function(z){return aggZones[z]||0;}))||1;
        [['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']].forEach(function(row,ri){
          const rowWrap=document.createElement('div');
          rowWrap.style.cssText='display:flex;gap:2px;margin-bottom:2px;';
          const leftEdge=document.createElement('div');
          const leCnt=ri===1?(aggZones['RGT-EDG']||0):0;
          leftEdge.style.cssText='width:16px;border-radius:2px;display:flex;align-items:center;'
            +'justify-content:center;font-size:7px;font-weight:700;flex-shrink:0;'
            +'background:rgba(217,119,6,'+(ri===1?Math.max(0.06,leCnt/czMax).toFixed(2):'0.06')+');'
            +'color:'+(leCnt/czMax>0.4?'#fff':'#334155')+';border:0.5px solid #e0f2fe;';
          leftEdge.textContent=ri===1&&leCnt>0?leCnt:'';
          rowWrap.appendChild(leftEdge);
          const innerWrap=document.createElement('div');
          innerWrap.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;flex:1;';
          row.forEach(function(zk){
            const cnt=aggZones[zk]||0;
            const intensity=cnt/innerMax;
            const cell=document.createElement('div');
            cell.style.cssText='height:28px;border-radius:2px;display:flex;align-items:center;'
              +'justify-content:center;font-size:9px;font-weight:700;border:0.5px solid #e0f2fe;'
              +'background:rgba(220,38,38,'+Math.max(0.06,intensity).toFixed(2)+');'
              +'color:'+(intensity>0.4?'#fff':'#334155')+';';
            cell.textContent=cnt>0?cnt:'';
            innerWrap.appendChild(cell);
          });
          rowWrap.appendChild(innerWrap);
          const rightEdge=document.createElement('div');
          const reCnt=ri===1?(aggZones['LFT-EDG']||0):0;
          rightEdge.style.cssText='width:16px;border-radius:2px;display:flex;align-items:center;'
            +'justify-content:center;font-size:7px;font-weight:700;flex-shrink:0;'
            +'background:rgba(217,119,6,'+(ri===1?Math.max(0.06,reCnt/czMax).toFixed(2):'0.06')+');'
            +'color:'+(reCnt/czMax>0.4?'#fff':'#334155')+';border:0.5px solid #e0f2fe;';
          rightEdge.textContent=ri===1&&reCnt>0?reCnt:'';
          rowWrap.appendChild(rightEdge);
          szWrap.appendChild(rowWrap);
        });
        // Edge bottom
        const edgeBot=document.createElement('div');
        edgeBot.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-bottom:2px;';
        ['BR-CRN','BOT-EDG','BL-CRN'].forEach(function(zk){
          const cell=document.createElement('div');
          const cnt=aggZones[zk]||0;
          const intensity=cnt/czMax;
          cell.style.cssText='height:18px;border-radius:2px;display:flex;align-items:center;'
            +'justify-content:center;font-size:7px;font-weight:700;border:0.5px solid #e0f2fe;'
            +'background:rgba(217,119,6,'+Math.max(0.06,intensity).toFixed(2)+');'
            +'color:'+(intensity>0.4?'#fff':'#334155')+';';
          cell.textContent=cnt>0?cnt:'';
          edgeBot.appendChild(cell);
        });
        szWrap.appendChild(edgeBot);
        midWrap.appendChild(szWrap);
        // Right chase
        const rChase=document.createElement('div');
        rChase.style.cssText='width:24px;border-radius:3px;display:flex;align-items:center;'
          +'justify-content:center;font-size:8px;font-weight:700;border:0.5px solid #e0f2fe;'
          +'background:rgba(59,130,246,'+Math.max(0.06,(aggZones['CIN']||0)/czMax).toFixed(2)+');'
          +'color:'+((aggZones['CIN']||0)/czMax>0.4?'#fff':'#334155')+';flex-shrink:0;';
        rChase.textContent=aggZones['CIN']||'';
        midWrap.appendChild(rChase);
        card.appendChild(midWrap);
        // Chase bottom
        const chaseBotWrap=document.createElement('div');
        chaseBotWrap.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:200px;margin:0 auto 8px auto;';
        ['CLO-L','CLO-M','CLO-R'].forEach(function(zk){
          chaseBotWrap.appendChild(heatCell(aggZones[zk]||0,czMax,'rgba(59,130,246,X)'));
        });
        card.appendChild(chaseBotWrap);
        // Hot/cold zone summary
        const innerZones=['TL','TM','TR','ML','MM','MR','BL','BM','BR'];
        const hotZone=innerZones.reduce(function(a,b){return (aggZones[a]||0)>(aggZones[b]||0)?a:b;});
        const coldZone=innerZones.reduce(function(a,b){return (aggZones[a]||0)<(aggZones[b]||0)?a:b;});
        const summaryEl=document.createElement('div');
        summaryEl.style.cssText='font-size:9px;color:#0c4a6e;font-weight:700;margin-top:4px;';
        summaryEl.innerHTML='<span style="color:#166534;">HOT: '+hotZone+' ('+Math.round((aggZones[hotZone]||0)/total*100)+'%)</span>'
          +' &nbsp; <span style="color:#991b1b;">COLD: '+coldZone+' ('+Math.round((aggZones[coldZone]||0)/total*100)+'%)</span>';
        card.appendChild(summaryEl);
        // Coaching note
        const noteEl=document.createElement('div');
        noteEl.style.cssText='font-size:9px;color:#475569;margin-top:8px;padding:6px;'
          +'background:#f0f9ff;border-radius:4px;line-height:1.5;border-left:3px solid '+oColor+';';
        const typeNames2={K:isFinish?'strikeouts':'strikes',FOUL:'fouls',BALL:'balls',HIT:'hits',PLAY:'balls in play'};
        const hotPct=Math.round((aggZones[hotZone]||0)/total*100);
        if(hotPct>40){
          noteEl.textContent='→ '+hotPct+'% of your '+typeNames2[oType]+' cluster in '+hotZone+'. Expand to other zones to stay unpredictable.';
        } else {
          noteEl.textContent='→ Good zone variety on your '+typeNames2[oType]+' outcomes. Keep distributing across the zone.';
        }
        card.appendChild(noteEl);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
        overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
      }
      // Build count selector buttons
      allCounts.forEach(function(ct,ci){
        const totalFromCount=Object.values(aggCT[ct]||{}).reduce(function(a,b){return a+b;},0);
        const btn=document.createElement('button');
        const goal=countGoalMap[ct]||'';
        const goalColor=countGoalColors[goal]||'#0c4a6e';
        btn.style.cssText='padding:6px 10px;border-radius:6px;cursor:pointer;'
          +'font-family:\'DM Mono\',monospace;font-size:9px;font-weight:700;'
          +'border:1.5px solid '+goalColor+';background:transparent;color:'+goalColor+';'
          +'display:flex;flex-direction:column;align-items:center;gap:1px;min-width:52px;';
        btn.innerHTML='<span style="font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:1px;">'+ct+'</span>'
          +'<span style="font-size:7px;opacity:0.8;">'+totalFromCount+' pitches</span>';
        btn.onclick=function(){
          // Update active state
          selectorWrap.querySelectorAll('button').forEach(function(b){
            b.style.background='transparent';
            b.style.color=b._goalColor;
          });
          btn.style.background=goalColor;
          btn.style.color='#fff';
          buildDecisionTree(ct);
        };
        btn._goalColor=goalColor;
        selectorWrap.appendChild(btn);
        // Show first count by default
        if(ci===0){
          btn.style.background=goalColor;
          btn.style.color='#fff';
        }
      });
      seqTab.appendChild(selectorWrap);
      seqTab.appendChild(treeContainer);
      // Build default tree for 0-0
      buildDecisionTree('0-0');
      // Export button
      const seqExportBtn=document.createElement('button');
      seqExportBtn.style.cssText='width:100%;margin-top:16px;padding:10px;border-radius:6px;'
        +'border:1px solid #0c4a6e;background:#e0f2fe;color:#0c4a6e;'
        +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;cursor:pointer;';
      seqExportBtn.textContent='EXPORT SEQUENCES REPORT TO PDF';
      seqExportBtn.onclick=function(){
        try{
          const raw=localStorage.getItem('pitchseq-game-history');
          const history=playerGamesFrom(raw); // ML part 1
          const exportData={
            tab:'sequences',
            games:history,
            profile:typeof getProfile==='function'?getProfile():null,
            generatedAt:Date.now()
          };
          localStorage.setItem('pitchseq-report-export',JSON.stringify(exportData));
          window.open('report.html?tab=sequences','_blank');
        }catch(e){alert('Could not export report.');}
      };
      seqTab.appendChild(seqExportBtn);
    }
  }catch(e){
    const seqErr=document.createElement('div');
    seqErr.style.cssText='padding:20px;color:#991b1b;font-size:11px;';
    seqErr.textContent='Error loading sequence data: '+e.message;
    seqTab.appendChild(seqErr);
  }

  // ── TUNNEL TAB ──
  const tunnelTab=tabContents['TUNNEL'];
  try{
    const tnRaw=localStorage.getItem('pitchseq-game-history');
    const tnGames=playerGamesFrom(tnRaw); // ML part 1
    // Filter games that have tunnel data
    const tnGamesWith=tnGames.filter(function(g){return g.totalTunnels>0;});
    const tnLabel=function(text){
      const s=document.createElement('div');
      s.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:13px;'
        +'color:#0c4a6e;letter-spacing:2px;border-bottom:1px solid #bae6fd;'
        +'padding-bottom:4px;margin:14px 0 8px 0;';
      s.textContent=text;
      tunnelTab.appendChild(s);
    };
    if(tnGamesWith.length===0){
      const tnMsg=document.createElement('div');
      tnMsg.style.cssText='padding:20px;text-align:center;font-size:11px;color:#475569;';
      tnMsg.innerHTML='No tunnel data yet.<br>Toggle TUNNEL ON in sim mode and play games to generate tunnel analysis.';
      tunnelTab.appendChild(tnMsg);
    } else {
      // Header
      const tnHdr=document.createElement('div');
      tnHdr.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
        +'color:#0c4a6e;letter-spacing:2px;margin-bottom:4px;';
      tnHdr.textContent='TUNNEL ANALYSIS';
      tunnelTab.appendChild(tnHdr);
      const tnSubHdr=document.createElement('div');
      tnSubHdr.style.cssText='font-size:9px;color:#475569;margin-bottom:12px;line-height:1.5;';
      tnSubHdr.textContent='Career tunnel data across '+tnGamesWith.length+' games with tunnel vision enabled.';
      tunnelTab.appendChild(tnSubHdr);
      // Aggregate tunnel data across all games
      const aggPairs={},aggOutcomes={},aggZones={};
      let totalTunnels=0,totalQuality=0,qualityCount=0;
      tnGamesWith.forEach(function(g){
        totalTunnels+=gameTunnelCount(g); // C6: tunnels (older games: their old count)
        if(g.avgTunnelQuality){totalQuality+=g.avgTunnelQuality;qualityCount++;}
        Object.entries(g.tunnelPairs||{}).forEach(function(e){
          aggPairs[e[0]]=(aggPairs[e[0]]||0)+e[1];
        });
        Object.entries(g.tunnelOutcomes||{}).forEach(function(e){
          if(!aggOutcomes[e[0]]) aggOutcomes[e[0]]={};
          Object.entries(e[1]).forEach(function(oe){
            aggOutcomes[e[0]][oe[0]]=(aggOutcomes[e[0]][oe[0]]||0)+oe[1];
          });
        });
        Object.entries(g.tunnelZones||{}).forEach(function(e){
          if(!aggZones[e[0]]) aggZones[e[0]]={};
          Object.entries(e[1]).forEach(function(ze){
            aggZones[e[0]][ze[0]]=(aggZones[e[0]][ze[0]]||0)+ze[1];
          });
        });
      });
      const avgQuality=qualityCount?Math.round(totalQuality/qualityCount):0;
      // ── Overview stats ──
      const tnOverview=document.createElement('div');
      tnOverview.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;';
      function tnStatBox(label,value,color){
        const box=document.createElement('div');
        box.style.cssText='background:#f0f9ff;border:1px solid #7dd3fc;border-radius:6px;'
          +'padding:8px;text-align:center;';
        box.innerHTML='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:24px;color:'
          +(color||'#0c4a6e')+';">'+value+'</div>'
          +'<div style="font-size:7px;color:#0c4a6e;letter-spacing:1px;font-weight:600;">'+label+'</div>';
        return box;
      }
      tnOverview.appendChild(tnStatBox('TOTAL TUNNELS',totalTunnels,'#0891b2'));
      tnOverview.appendChild(tnStatBox('AVG QUALITY',avgQuality+'%',avgQuality>=60?'#166534':avgQuality>=40?'#ca8a04':'#991b1b'));
      tnOverview.appendChild(tnStatBox('GAMES TRACKED',tnGamesWith.length,'#0c4a6e'));
      tunnelTab.appendChild(tnOverview);
      // Quality explanation
      const tnQualNote=document.createElement('div');
      tnQualNote.style.cssText='font-size:9px;color:#475569;margin-bottom:12px;'
        +'padding:6px;background:#f0f9ff;border-radius:4px;border-left:3px solid #0891b2;';
      tnQualNote.textContent='Tunnel quality measures how closely two pitches share the same early flight path (0-100%). '
        +'Higher quality means the batter has less time to distinguish between pitches.';
      tunnelTab.appendChild(tnQualNote);
      // ── Top tunnel pairs ──
      tnLabel('TOP TUNNEL PAIRS');
      const sortedPairs=Object.entries(aggPairs).sort(function(a,b){return b[1]-a[1];});
      const maxPairCount=sortedPairs[0]?sortedPairs[0][1]:1;
      sortedPairs.slice(0,8).forEach(function(e){
        const pair=e[0],count=e[1];
        const pairOutcomes=aggOutcomes[pair]||{};
        const pairTotal=Object.values(pairOutcomes).reduce(function(a,b){return a+b;},0)||1;
        // Calculate strike/positive outcomes
        const positiveOutcomes=['STRIKEOUT','CALLED STRIKE','SWING & MISS','CHECK SWING (STRIKE)','GROUND OUT','POP FLY'];
        const positiveCount=positiveOutcomes.reduce(function(s,o){return s+(pairOutcomes[o]||0);},0);
        const positivePct=Math.round(positiveCount/pairTotal*100);
        const foulCount=Object.entries(pairOutcomes).reduce(function(s,e){
          return s+(e[0].startsWith('FOUL')?e[1]:0);
        },0);
        const hitCount=['SINGLE','DOUBLE','TRIPLE','HOME RUN'].reduce(function(s,o){
          return s+(pairOutcomes[o]||0);
        },0);
        const pct=Math.round(count/maxPairCount*100);
        const row=document.createElement('div');
        row.style.cssText='margin-bottom:8px;padding:8px;border-radius:6px;'
          +'background:'+(positivePct>=60?'#f0fff4':positivePct>=40?'#f0f9ff':'#fff1f0')+';'
          +'border:1px solid '+(positivePct>=60?'#86efac':positivePct>=40?'#7dd3fc':'#fca5a5')+';';
        // Pair name and count
        const pairHdr=document.createElement('div');
        pairHdr.style.cssText='display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;';
        pairHdr.innerHTML='<span style="font-family:\'Bebas Neue\',sans-serif;font-size:14px;'
          +'color:#0c4a6e;letter-spacing:1px;">'+pair+'</span>'
          +'<span style="font-size:9px;font-weight:700;color:#0c4a6e;">'+count+' tunnels</span>';
        row.appendChild(pairHdr);
        // Bar
        const barWrap=document.createElement('div');
        barWrap.style.cssText='background:#bae6fd;border-radius:2px;height:8px;margin-bottom:6px;';
        const barFill=document.createElement('div');
        barFill.style.cssText='height:100%;border-radius:2px;width:'+pct+'%;'
          +'background:'+(positivePct>=60?'#166534':positivePct>=40?'#0891b2':'#991b1b')+';';
        barWrap.appendChild(barFill);
        row.appendChild(barWrap);
        // Outcome breakdown
        const outcomeRow=document.createElement('div');
        outcomeRow.style.cssText='display:flex;gap:8px;flex-wrap:wrap;font-size:8px;font-weight:700;';
        const kCount=['STRIKEOUT','SWING & MISS','CALLED STRIKE'].reduce(function(s,o){return s+(pairOutcomes[o]||0);},0);
        const ballCount2=(['BALL','CALLED BALL']).reduce(function(s,o){return s+(pairOutcomes[o]||0);},0);
        if(kCount>0) outcomeRow.innerHTML+='<span style="color:#166534;">★ '+Math.round(kCount/pairTotal*100)+'% K/Strike</span>';
        if(foulCount>0) outcomeRow.innerHTML+='<span style="color:#ca8a04;">◆ '+Math.round(foulCount/pairTotal*100)+'% Foul</span>';
        if(ballCount2>0) outcomeRow.innerHTML+='<span style="color:#64748b;">○ '+Math.round(ballCount2/pairTotal*100)+'% Ball</span>';
        if(hitCount>0) outcomeRow.innerHTML+='<span style="color:#991b1b;">▲ '+Math.round(hitCount/pairTotal*100)+'% Hit</span>';
        row.appendChild(outcomeRow);
        // Coaching note
        if(hitCount>0&&hitCount/pairTotal>0.15){
          const warn=document.createElement('div');
          warn.style.cssText='font-size:8px;color:#991b1b;margin-top:4px;font-weight:700;';
          warn.textContent='⚠ Batter making contact on this tunnel — vary the sequence';
          row.appendChild(warn);
        } else if(positivePct>=60){
          const good=document.createElement('div');
          good.style.cssText='font-size:8px;color:#166534;margin-top:4px;font-weight:700;';
          good.textContent='✓ Effective tunnel — keep using this combination';
          row.appendChild(good);
        }
        tunnelTab.appendChild(row);
      });
      // ── Zone heat map ──
      tnLabel('WHERE TUNNELS ARE CREATED');
      const allTunnelZones={};
      Object.values(aggZones).forEach(function(zoneMap){
        Object.entries(zoneMap).forEach(function(e){
          allTunnelZones[e[0]]=(allTunnelZones[e[0]]||0)+e[1];
        });
      });
      const zoneOrder=[['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']];
      const maxZone=Math.max.apply(null,Object.values(allTunnelZones))||1;
      const zmWrap=document.createElement('div');
      zmWrap.style.cssText='max-width:200px;margin:0 auto 12px auto;';
      const zmNote=document.createElement('div');
      zmNote.style.cssText='font-size:8px;color:#475569;text-align:center;margin-bottom:6px;';
      zmNote.textContent='Zones where tunneled pitches land (catcher\'s POV)';
      zmWrap.appendChild(zmNote);
      const zmGrid=document.createElement('div');
      zmGrid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:3px;';
      zoneOrder.forEach(function(row){
        row.forEach(function(zk){
          const cnt=allTunnelZones[zk]||0;
          const intensity=cnt/maxZone;
          const cell=document.createElement('div');
          cell.style.cssText='height:40px;border-radius:3px;display:flex;align-items:center;'
            +'justify-content:center;font-size:10px;font-weight:700;border:0.5px solid #bae6fd;'
            +'background:rgba(8,145,178,'+Math.max(0.06,intensity).toFixed(2)+');'
            +'color:'+(intensity>0.4?'#fff':'#334155')+';';
          cell.textContent=cnt>0?cnt:'';
          zmGrid.appendChild(cell);
        });
      });
      zmWrap.appendChild(zmGrid);
      tunnelTab.appendChild(zmWrap);
      // ── Tunnel coaching insights ──
      tnLabel('TUNNEL COACHING INSIGHTS');
      const insights=[];
      // Most effective tunnel pair
      const bestPair=sortedPairs[0];
      if(bestPair){
        const bp=bestPair[0];
        const bpOut=aggOutcomes[bp]||{};
        const bpTotal=Object.values(bpOut).reduce(function(a,b){return a+b;},0)||1;
        const bpK=['STRIKEOUT','SWING & MISS','CALLED STRIKE'].reduce(function(s,o){return s+(bpOut[o]||0);},0);
        insights.push('→ Your best tunnel: '+bp+' ('+bestPair[1]+' times, '+Math.round(bpK/bpTotal*100)+'% positive outcome)');
      }
      // Quality assessment
      if(avgQuality>=65){
        insights.push('✓ Excellent tunnel quality ('+avgQuality+'%) — your release point is very consistent');
      } else if(avgQuality>=45){
        insights.push('→ Good tunnel quality ('+avgQuality+'%) — focus on consistent release point to improve');
      } else {
        insights.push('⚠ Low tunnel quality ('+avgQuality+'%) — work on release point consistency');
      }
      // Same pitch tunneling
      const samePitchTunnels=sortedPairs.filter(function(e){
        const parts=e[0].split('→');
        return parts[0]===parts[1];
      });
      if(samePitchTunnels.length>0){
        insights.push('→ '+samePitchTunnels[0][0]+' tunnels with itself ('+samePitchTunnels[0][1]+'x) — consistent arm slot on repeated pitches');
      }
      insights.forEach(function(insight){
        const el=document.createElement('div');
        el.style.cssText='font-size:9px;color:#0c4a6e;font-weight:600;'
          +'padding:4px 6px;border-left:3px solid #0891b2;'
          +'background:#f0f9ff;margin-bottom:4px;line-height:1.5;';
        el.textContent=insight;
        tunnelTab.appendChild(el);
      });
      // Export button
      // ── Tunnels by inning ──
      const allTunnelsByInning={};
      tnGamesWith.forEach(function(g){
        Object.entries(g.tunnelsByInning||{}).forEach(function(e){
          const inn=parseInt(e[0]);
          allTunnelsByInning[inn]=(allTunnelsByInning[inn]||0)+e[1];
        });
      });
      if(Object.keys(allTunnelsByInning).length>0){
        tnLabel('TUNNELS BY INNING');
        const tbiNote=document.createElement('div');
        tbiNote.style.cssText='font-size:8px;color:#475569;margin-bottom:8px;';
        tbiNote.textContent='Career tunnel totals per inning. Declining tunnels late in game may indicate fatigue affecting release point consistency.';
        tunnelTab.appendChild(tbiNote);
        // Aggregate tunnelsByInningDetail across all games
        const allTbiDetail={};
        tnGamesWith.forEach(function(g){
          Object.entries(g.tunnelsByInningDetail||{}).forEach(function(e){
            const inn=e[0];
            if(!allTbiDetail[inn]) allTbiDetail[inn]={pairs:{},zones:{}};
            Object.entries(e[1].pairs||{}).forEach(function(pe){
              allTbiDetail[inn].pairs[pe[0]]=(allTbiDetail[inn].pairs[pe[0]]||0)+pe[1];
            });
            Object.entries(e[1].zones||{}).forEach(function(ze){
              allTbiDetail[inn].zones[ze[0]]=(allTbiDetail[inn].zones[ze[0]]||0)+ze[1];
            });
          });
        });
        // Inning tunnel popup function
        function showTunnelInningPopup(inn,count,detail){
          const existing=document.getElementById('tunnel-inning-popup');
          if(existing) existing.remove();
          const overlay=document.createElement('div');
          overlay.id='tunnel-inning-popup';
          overlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
            +'z-index:11000;background:rgba(0,0,0,0.75);display:flex;'
            +'align-items:center;justify-content:center;';
          const card=document.createElement('div');
          card.style.cssText='background:#fff;border-radius:12px;padding:20px;'
            +'max-width:360px;width:90%;border:2px solid #0891b2;max-height:80vh;overflow-y:auto;';
          // Header
          const hdr=document.createElement('div');
          hdr.style.cssText='display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;';
          const title=document.createElement('div');
          title.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:18px;'
            +'color:#0891b2;letter-spacing:2px;';
          title.textContent='INNING '+inn+' — '+count+' TUNNELS';
          const closeBtn=document.createElement('button');
          closeBtn.style.cssText='background:transparent;border:1px solid #bae6fd;'
            +'color:#0c4a6e;padding:3px 8px;border-radius:4px;cursor:pointer;'
            +'font-family:\'DM Mono\',monospace;font-size:9px;';
          closeBtn.textContent='CLOSE';
          closeBtn.onclick=function(){overlay.remove();};
          hdr.appendChild(title);hdr.appendChild(closeBtn);
          card.appendChild(hdr);
          // Top tunnel pairs this inning
          const pairsLabel=document.createElement('div');
          pairsLabel.style.cssText='font-size:8px;font-weight:700;color:#0c4a6e;'
            +'letter-spacing:1px;margin-bottom:6px;';
          pairsLabel.textContent='TOP TUNNEL PAIRS';
          card.appendChild(pairsLabel);
          const sortedPairs=Object.entries(detail.pairs||{})
            .sort(function(a,b){return b[1]-a[1];}).slice(0,5);
          const maxPairCount=sortedPairs[0]?sortedPairs[0][1]:1;
          sortedPairs.forEach(function(e){
            const pair=e[0],cnt=e[1];
            const pct=Math.round(cnt/count*100);
            const barPct=Math.round(cnt/maxPairCount*100);
            const pRow=document.createElement('div');
            pRow.style.cssText='margin-bottom:5px;';
            const pHdr=document.createElement('div');
            pHdr.style.cssText='display:flex;justify-content:space-between;'
              +'font-size:8px;font-weight:700;color:#0c4a6e;margin-bottom:2px;';
            pHdr.innerHTML='<span>'+pair+'</span><span style="color:#0891b2;">'+cnt+'x ('+pct+'%)</span>';
            pRow.appendChild(pHdr);
            const bWrap=document.createElement('div');
            bWrap.style.cssText='background:#e0f2fe;border-radius:2px;height:8px;';
            const bFill=document.createElement('div');
            bFill.style.cssText='height:100%;border-radius:2px;width:'+barPct+'%;background:#0891b2;';
            bWrap.appendChild(bFill);
            pRow.appendChild(bWrap);
            card.appendChild(pRow);
          });
          // Zone heat map
          const zmLbl=document.createElement('div');
          zmLbl.style.cssText='font-size:8px;font-weight:700;color:#0c4a6e;'
            +'letter-spacing:1px;margin:10px 0 4px 0;';
          zmLbl.textContent='ZONE HEAT MAP (CATCHER\'S POV)';
          card.appendChild(zmLbl);
          const zoneOrder=[['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']];
          const zones=detail.zones||{};
          const maxZ=Math.max.apply(null,Object.values(zones))||1;
          const zmGrid=document.createElement('div');
          zmGrid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);'
            +'gap:3px;max-width:180px;margin:0 auto 8px auto;';
          zoneOrder.forEach(function(rowZ){
            rowZ.forEach(function(zk){
              const cnt=zones[zk]||0;
              const intensity=cnt/maxZ;
              const cell=document.createElement('div');
              cell.style.cssText='height:36px;border-radius:3px;display:flex;align-items:center;'
                +'justify-content:center;font-size:10px;font-weight:700;border:0.5px solid #bae6fd;'
                +'background:rgba(8,145,178,'+Math.max(0.06,intensity).toFixed(2)+');'
                +'color:'+(intensity>0.4?'#fff':'#334155')+';';
              cell.textContent=cnt>0?cnt:'';
              zmGrid.appendChild(cell);
            });
          });
          card.appendChild(zmGrid);
          overlay.appendChild(card);
          document.body.appendChild(overlay);
          overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
        }
        const innings=Object.keys(allTunnelsByInning).map(Number).sort(function(a,b){return a-b;});
        const maxTunnels=Math.max.apply(null,Object.values(allTunnelsByInning))||1;
        innings.forEach(function(inn){
          const count=allTunnelsByInning[inn];
          const pct=Math.round(count/maxTunnels*100);
          const detail=allTbiDetail[inn]||{pairs:{},zones:{}};
          const row=document.createElement('div');
          row.style.cssText='margin-bottom:5px;cursor:pointer;';
          row.title='Click to see inning '+inn+' tunnel details';
          const rowHdr=document.createElement('div');
          rowHdr.style.cssText='display:flex;justify-content:space-between;'
            +'font-size:8px;font-weight:700;color:#0c4a6e;margin-bottom:2px;';
          rowHdr.innerHTML='<span>INN '+inn+' <span style="font-size:7px;color:#0891b2;">TAP FOR DETAILS</span></span>'
            +'<span style="color:#0891b2;">'+count+' tunnels</span>';
          row.appendChild(rowHdr);
          const barWrap=document.createElement('div');
          barWrap.style.cssText='background:#e0f2fe;border-radius:3px;height:10px;';
          const barFill=document.createElement('div');
          barFill.style.cssText='height:100%;border-radius:3px;width:'+pct+'%;background:#0891b2;';
          barWrap.appendChild(barFill);
          row.appendChild(barWrap);
          row.addEventListener('click',function(){
            showTunnelInningPopup(inn,count,detail);
          });
          tunnelTab.appendChild(row);
        });
        // Fatigue insight
        if(innings.length>=4){
          const earlyAvg=(allTunnelsByInning[1]||0)+(allTunnelsByInning[2]||0);
          const lateAvg=(allTunnelsByInning[innings[innings.length-2]]||0)
            +(allTunnelsByInning[innings[innings.length-1]]||0);
          const fatigueEl=document.createElement('div');
          fatigueEl.style.cssText='font-size:9px;font-weight:700;margin-top:6px;padding:6px;'
            +'border-radius:4px;border-left:3px solid '+(lateAvg<earlyAvg*0.7?'#991b1b':'#0891b2')+';'
            +'background:'+(lateAvg<earlyAvg*0.7?'#fff1f0':'#f0f9ff')+';';
          fatigueEl.textContent=lateAvg<earlyAvg*0.7?
            '⚠ Tunnel frequency drops significantly late in games — fatigue may be affecting release point consistency':
            '✓ Tunnel frequency consistent across innings — good release point endurance';
          tunnelTab.appendChild(fatigueEl);
        }
      }
      const tnExportBtn=document.createElement('button');
      tnExportBtn.style.cssText='width:100%;margin-top:16px;padding:10px;border-radius:6px;'
        +'border:1px solid #0c4a6e;background:#e0f2fe;color:#0c4a6e;'
        +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;cursor:pointer;';
      tnExportBtn.textContent='EXPORT TUNNEL REPORT TO PDF';
      tnExportBtn.onclick=function(){
        try{
          const raw=localStorage.getItem('pitchseq-game-history');
          const history=playerGamesFrom(raw); // ML part 1
          const exportData={
            tab:'tunnel',
            games:history,
            profile:typeof getProfile==='function'?getProfile():null,
            generatedAt:Date.now()
          };
          localStorage.setItem('pitchseq-report-export',JSON.stringify(exportData));
          setTimeout(function(){ window.open('report.html?tab=tunnel','_blank'); }, 150);
        }catch(e){alert('Could not export report.');}
      };
      tunnelTab.appendChild(tnExportBtn);
    }
  }catch(e){
    const tnErr=document.createElement('div');
    tnErr.style.cssText='padding:20px;color:#991b1b;font-size:11px;';
    tnErr.textContent='Error loading tunnel data: '+e.message;
    tunnelTab.appendChild(tnErr);
  }

  // ── COUNTER PLAN TAB ──
  const counterTab=tabContents['COUNTER'];
  try{
    const cpRaw=localStorage.getItem('pitchseq-game-history');
    const cpGames=playerGamesFrom(cpRaw); // ML part 1
    const cpProfile=typeof getProfile==='function'?getProfile():null;
    const cpArsenal=cpProfile&&cpProfile.arsenal?cpProfile.arsenal:[];
    // Pitch family safety rules
    const PITCH_SAFE_ZONES=CARD_SAFE_ZONES; // moved to the top level (pitcher card, Dec 8)
    const FASTBALL_FAMILY=['4FB','2FB','SK','CT','FK'];
    const BREAKING_FAMILY=['SL','CB','SWP','SLV','KC'];
    const OFFSPEED_FAMILY=['CH','SCR','EPH','SP','KN'];
    function pitchFamily(pk){
      if(FASTBALL_FAMILY.includes(pk)) return 'fastball';
      if(BREAKING_FAMILY.includes(pk)) return 'breaking';
      return 'offspeed';
    }
    function isSafeZone(pk,zk){
      const safe=PITCH_SAFE_ZONES[pk];
      if(!safe) return true;
      return safe.includes(zk);
    }
    function getBestCounterPitch(currentPk,excludePk,arsenal){
      const currentFamily=pitchFamily(currentPk);
      // Counter hierarchy based on current pitch family
      let preferred=[];
      if(currentFamily==='fastball'){
        // Speed change first — offspeed, then breaking
        preferred=OFFSPEED_FAMILY.concat(BREAKING_FAMILY);
      } else if(currentFamily==='breaking'){
        // Go up with fastball
        preferred=FASTBALL_FAMILY.concat(OFFSPEED_FAMILY);
      } else {
        // Offspeed failing — try different offspeed or fastball
        preferred=FASTBALL_FAMILY.concat(OFFSPEED_FAMILY);
      }
      return preferred.find(function(pk){
        return pk!==excludePk&&arsenal.includes(pk);
      })||null;
    }
    // Load previous recommendations for evolution tracking
    let prevRecs=[];
    try{
      const prevRaw=localStorage.getItem('pitchseq-counter-history');
      if(prevRaw) prevRecs=JSON.parse(prevRaw).recommendations||[];
    }catch(e){}
    if(cpGames.length<5){
      const cpMsg=document.createElement('div');
      cpMsg.style.cssText='padding:20px;text-align:center;font-size:11px;color:#475569;';
      cpMsg.textContent='Play at least 5 games to generate a counter plan. You have '+cpGames.length+' games.';
      counterTab.appendChild(cpMsg);
    } else {
      // Aggregate career data
      const cpCT={},cpFP={},cpSeq={},cpZM={},cpCO={};
      cpGames.forEach(function(g){
        Object.entries(g.countTendencies||{}).forEach(function(e){
          if(!cpCT[e[0]]) cpCT[e[0]]={};
          Object.entries(e[1]).forEach(function(pe){cpCT[e[0]][pe[0]]=(cpCT[e[0]][pe[0]]||0)+pe[1];});
        });
        Object.entries(g.firstPitches||{}).forEach(function(e){cpFP[e[0]]=(cpFP[e[0]]||0)+e[1];});
        Object.entries(g.sequences||{}).forEach(function(e){cpSeq[e[0]]=(cpSeq[e[0]]||0)+e[1];});
        Object.entries(g.zoneMap||{}).forEach(function(e){cpZM[e[0]]=(cpZM[e[0]]||0)+e[1];});
        Object.entries(g.countOutcomes||{}).forEach(function(e){
          if(!cpCO[e[0]]) cpCO[e[0]]={};
          Object.entries(e[1]).forEach(function(oe){cpCO[e[0]][oe[0]]=(cpCO[e[0]][oe[0]]||0)+oe[1];});
        });
      });
      // Helper: top pitch in a count
      function topInCount(ct){
        const d=cpCT[ct];
        if(!d) return null;
        const total=Object.values(d).reduce(function(a,b){return a+b;},0)||1;
        const top=Object.entries(d).sort(function(a,b){return b[1]-a[1];})[0];
        return top?{pk:top[0],pct:Math.round(top[1]/total*100)}:null;
      }
      // Helper: finish rate for a count
      function finishRate(ct){
        const d=cpCO[ct];
        if(!d) return 0;
        const total=Object.values(d).reduce(function(a,b){return a+b;},0)||1;
        const finish=['STRIKEOUT','GROUND OUT','POP FLY'].reduce(function(s,o){return s+(d[o]||0);},0);
        return Math.round(finish/total*100);
      }
      // Header
      const cpHdr=document.createElement('div');
      cpHdr.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
        +'color:#0c4a6e;letter-spacing:2px;margin-bottom:4px;';
      cpHdr.textContent='GO AGAINST YOUR PATTERNS';
      counterTab.appendChild(cpHdr);
      const cpSubHdr=document.createElement('div');
      cpSubHdr.style.cssText='font-size:9px;color:#475569;margin-bottom:12px;line-height:1.5;';
      cpSubHdr.textContent='Based on '+cpGames.length+' games. Recommendations use only pitches in your arsenal.';
      counterTab.appendChild(cpSubHdr);
      function cpLabel(text){
        const s=document.createElement('div');
        s.style.cssText='font-family:\'Bebas Neue\',sans-serif;font-size:13px;'
          +'color:#0c4a6e;letter-spacing:2px;border-bottom:1px solid #bae6fd;'
          +'padding-bottom:4px;margin:14px 0 8px 0;';
        s.textContent=text;
        counterTab.appendChild(s);
      }
      function cpRec(text,type,detail){
        const el=document.createElement('div');
        const colors={alert:'#991b1b',warn:'#92400e',good:'#166534',info:'#0891b2'};
        const bgs={alert:'#fff1f0',warn:'#fffbeb',good:'#f0fff4',info:'#f0f9ff'};
        el.style.cssText='padding:8px 10px;border-radius:6px;margin-bottom:6px;'
          +'border-left:4px solid '+(colors[type]||'#0c4a6e')+';'
          +'background:'+(bgs[type]||'#f0f9ff')+';';
        el.innerHTML='<div style="font-size:10px;font-weight:700;color:'+(colors[type]||'#0c4a6e')+';">'+text+'</div>'
          +(detail?'<div style="font-size:8px;color:#475569;margin-top:3px;line-height:1.5;">'+detail+'</div>':'');
        counterTab.appendChild(el);
      }
      // ── Section 1: Top pattern alerts ──
      cpLabel('YOUR BIGGEST TELLS');
      const alerts=[];
      // First pitch
      const fpTotal=Object.values(cpFP).reduce(function(a,b){return a+b;},0)||1;
      const topFP=Object.entries(cpFP).sort(function(a,b){return b[1]-a[1];})[0];
      if(topFP&&topFP[1]/fpTotal>0.45){
        const counterFP=getBestCounterPitch(topFP[0],topFP[0],cpArsenal);
        alerts.push({
          text:'FIRST PITCH: '+topFP[0]+' '+Math.round(topFP[1]/fpTotal*100)+'% — batter is sitting on your opener',
          type:'alert',
          detail:counterFP?'→ Mix in '+counterFP+' as your opener to keep batter guessing':'→ Vary your first pitch — lead with different pitch types'
        });
      }
      // Key counts
      ['0-0','1-0','3-2'].forEach(function(ct){
        const top=topInCount(ct);
        if(top&&top.pct>=60){
          const counter=getBestCounterPitch(top.pk,top.pk,cpArsenal);
          const fr=finishRate(ct);
          const isGood=fr>=50;
          alerts.push({
            text:ct+' COUNT: '+top.pk+' '+top.pct+'% — '+(isGood?'working well':'predictable, low finish rate '+fr+'%'),
            type:isGood?'good':'alert',
            detail:isGood?'✓ Keep this pattern — it\'s generating outs':
              (counter?'→ Mix in '+counter+' to same location for speed change':'→ Vary pitch type in this count')
          });
        }
      });
      // Top predictable sequence
      const topSeq=Object.entries(cpSeq).sort(function(a,b){return b[1]-a[1];})[0];
      if(topSeq&&topSeq[1]>=5){
        const parts=topSeq[0].split('→');
        if(parts.length===2){
          const prevPk=parts[0].trim();
          const nextPk=parts[1].trim();
          const seqTotal=Object.values(cpSeq).reduce(function(a,b){return a+b;},0)||1;
          const seqPct=Math.round(topSeq[1]/seqTotal*100);
          if(seqPct>=40){
            const counter=getBestCounterPitch(nextPk,nextPk,cpArsenal);
            alerts.push({
              text:'SEQUENCE: After '+prevPk+' → '+nextPk+' '+seqPct+'% — predictable follow-up',
              type:'warn',
              detail:counter?'→ After '+prevPk+' try '+counter+' to same location before going to '+nextPk:'→ Mix up your follow-up pitch after '+prevPk
            });
          }
        }
      }
      if(!alerts.length){
        cpRec('✓ No major pattern alerts — good variety!','good','Your pitch sequences are well mixed. Keep varying your approach.');
      } else {
        alerts.slice(0,4).forEach(function(a){cpRec(a.text,a.type,a.detail);});
      }
      // ── Section 2: Zone heat maps ──
      cpLabel('YOUR ZONES VS COUNTER ZONES');
      const zmNote=document.createElement('div');
      zmNote.style.cssText='font-size:8px;color:#475569;margin-bottom:8px;';
      zmNote.textContent='Left: your most frequent zones. Right: suggested counter zones (safe for your arsenal).';
      counterTab.appendChild(zmNote);
      const zmWrapCP=document.createElement('div');
      zmWrapCP.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:8px;';
      // Your zones
      const yourZoneDiv=document.createElement('div');
      const yourZoneLbl=document.createElement('div');
      yourZoneLbl.style.cssText='font-size:8px;font-weight:700;color:#991b1b;text-align:center;margin-bottom:4px;';
      yourZoneLbl.textContent='YOUR PATTERN';
      yourZoneDiv.appendChild(yourZoneLbl);
      // Counter zones — zones you rarely use that are safe for your pitches
      const counterZoneDiv=document.createElement('div');
      const counterZoneLbl=document.createElement('div');
      counterZoneLbl.style.cssText='font-size:8px;font-weight:700;color:#166534;text-align:center;margin-bottom:4px;';
      counterZoneLbl.textContent='GO HERE INSTEAD';
      counterZoneDiv.appendChild(counterZoneLbl);
      const innerZones=['TL','TM','TR','ML','MM','MR','BL','BM','BR'];
      const maxZone=Math.max.apply(null,innerZones.map(function(z){return cpZM[z]||0;}))||1;
      // Find top 3 and bottom 3 inner zones
      const zoneSorted=innerZones.slice().sort(function(a,b){return (cpZM[b]||0)-(cpZM[a]||0);});
      const topZones=zoneSorted.slice(0,3);
      const bottomZones=zoneSorted.slice(-3);
      // Safe counter zones — bottom zones that are safe for arsenal
      const safeCounterZones=bottomZones.filter(function(zk){
        return cpArsenal.some(function(pk){return isSafeZone(pk,zk);});
      });
      const zoneOrder=[['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']];
      function buildZoneGrid(container,highlightZones,highlightColor,defaultColor){
        const grid=document.createElement('div');
        grid.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:2px;max-width:140px;margin:0 auto;';
        zoneOrder.forEach(function(row){
          row.forEach(function(zk){
            const cnt=cpZM[zk]||0;
            const isHighlight=highlightZones.includes(zk);
            const intensity=cnt/maxZone;
            const cell=document.createElement('div');
            cell.style.cssText='height:32px;border-radius:3px;display:flex;align-items:center;'
              +'justify-content:center;font-size:9px;font-weight:700;'
              +'border:'+(isHighlight?'2px':'0.5px')+' solid '+(isHighlight?highlightColor:'#bae6fd')+';'
              +'background:'+(isHighlight?highlightColor:'rgba(220,38,38,'+Math.max(0.04,intensity).toFixed(2)+')')+';'
              +'color:'+(isHighlight||intensity>0.4?'#fff':'#334155')+';';
            cell.textContent=cnt>0?cnt:'';
            grid.appendChild(cell);
          });
        });
        container.appendChild(grid);
      }
      buildZoneGrid(yourZoneDiv,topZones,'#991b1b','');
      buildZoneGrid(counterZoneDiv,safeCounterZones,'#166534','');
      zmWrapCP.appendChild(yourZoneDiv);
      zmWrapCP.appendChild(counterZoneDiv);
      counterTab.appendChild(zmWrapCP);
      // Zone coaching note
      if(safeCounterZones.length>0){
        const zoneNote=document.createElement('div');
        zoneNote.style.cssText='font-size:9px;color:#0c4a6e;font-weight:600;'
          +'padding:6px;background:#f0fff4;border-radius:4px;border-left:3px solid #166534;margin-bottom:4px;';
        zoneNote.textContent='→ Your underused zones: '+safeCounterZones.join(', ')+'. These are safe for your arsenal pitches.';
        counterTab.appendChild(zoneNote);
      }
      // ── Section 3: Two-strike analysis ──
      // ── Opener gap analysis ──
      const cpFPO={};
      cpGames.forEach(function(g){
        Object.entries(g.firstPitchOutcomes||{}).forEach(function(e){
          const key=e[0];
          if(!cpFPO[key]) cpFPO[key]={strikes:0,total:0};
          cpFPO[key].strikes+=e[1].strikes||0;
          cpFPO[key].total+=e[1].total||0;
        });
      });
      const cpFPOFiltered=Object.entries(cpFPO)
        .filter(function(e){return e[1].total>=5;})
        .sort(function(a,b){return (b[1].strikes/b[1].total)-(a[1].strikes/a[1].total);});
      if(cpFPOFiltered.length>=2){
        cpLabel('OPENING PITCH COMPARISONS');
        const best=cpFPOFiltered[0];
        const worst=cpFPOFiltered[cpFPOFiltered.length-1];
        const bestRate=Math.round(best[1].strikes/best[1].total*100);
        const worstRate=Math.round(worst[1].strikes/worst[1].total*100);
        const gap=bestRate-worstRate;
        if(gap>=15){
          const gapEl=document.createElement('div');
          gapEl.style.cssText='padding:10px;border-radius:6px;margin-bottom:8px;'
            +'background:#fff1f0;border:2px solid #991b1b;';
          gapEl.innerHTML='<div style="font-size:10px;font-weight:700;color:#991b1b;margin-bottom:6px;">'
            +'🎯 OPENING PITCH GAP DETECTED</div>'
            +'<div style="font-size:9px;color:#0c4a6e;margin-bottom:4px;">'
            +'<strong>Best opener:</strong> '+best[0]+' → '+bestRate+'% strike rate ('+best[1].total+' pitches)</div>'
            +'<div style="font-size:9px;color:#0c4a6e;margin-bottom:6px;">'
            +'<strong>Worst opener:</strong> '+worst[0]+' → '+worstRate+'% strike rate ('+worst[1].total+' pitches)</div>'
            +'<div style="font-size:9px;font-weight:700;color:#991b1b;">'
            +'→ Use '+best[0].split('→')[0]+' to '+best[0].split('→')[1]+' more as your opener. '
            +'Avoid '+worst[0].split('→')[0]+' to '+worst[0].split('→')[1]+' as opener — '+gap+'% lower strike rate.</div>';
          counterTab.appendChild(gapEl);
        } else {
          const noGapEl=document.createElement('div');
          noGapEl.style.cssText='padding:8px;border-radius:6px;margin-bottom:8px;'
            +'background:#f0fff4;border:1px solid #86efac;font-size:9px;color:#166534;font-weight:700;';
          noGapEl.textContent='✓ Your opener strike rates are consistent across pitch+location combos — good variety.';
          counterTab.appendChild(noGapEl);
        }
      } else {
        const buildingEl=document.createElement('div');
        buildingEl.style.cssText='padding:8px;border-radius:6px;margin-bottom:8px;background:#f8fafc;border:1px solid #cbd5e1;font-size:9px;color:#475569;font-weight:700;';
        buildingEl.textContent='📊 Building data — keep playing to unlock opening pitch comparisons.';
        counterTab.appendChild(buildingEl);
      }
      cpLabel('TWO-STRIKE FINISH ANALYSIS');
      const twoStrikeCounts=['0-2','1-2','2-2','3-2'];
      twoStrikeCounts.forEach(function(ct){
        const top=topInCount(ct);
        if(!top) return;
        const fr=finishRate(ct);
        const isSuccess=fr>=50;
        const box=document.createElement('div');
        box.style.cssText='padding:8px;border-radius:6px;margin-bottom:6px;'
          +'background:'+(isSuccess?'#f0fff4':'#fff1f0')+';'
          +'border:1px solid '+(isSuccess?'#86efac':'#fca5a5')+';';
        const boxHdr=document.createElement('div');
        boxHdr.style.cssText='display:flex;justify-content:space-between;'
          +'font-size:9px;font-weight:700;color:#0c4a6e;margin-bottom:4px;';
        boxHdr.innerHTML='<span>'+ct+' COUNT</span>'
          +'<span style="color:'+(isSuccess?'#166534':'#991b1b')+';">'
          +fr+'% finish rate '+(isSuccess?'✓':'⚠')+'</span>';
        box.appendChild(boxHdr);
        const pitchLine=document.createElement('div');
        pitchLine.style.cssText='font-size:8px;color:#475569;margin-bottom:4px;';
        pitchLine.textContent='Top pitch: '+top.pk+' '+top.pct+'% of the time';
        box.appendChild(pitchLine);
        const adviceLine=document.createElement('div');
        adviceLine.style.cssText='font-size:9px;font-weight:700;'
          +'color:'+(isSuccess?'#166534':'#991b1b')+';';
        if(isSuccess){
          adviceLine.textContent='✓ Keep this approach — generating outs effectively';
        } else {
          const counter=getBestCounterPitch(top.pk,top.pk,cpArsenal);
          // Check if previously recommended
          const prevRec=prevRecs.find(function(r){return r.count===ct;});
          if(prevRec&&counter){
            // Escalate — previous recommendation not working
            adviceLine.textContent='→ Previously tried '+prevRec.suggestion+'. Try '+counter+' BELOW zone next — make batter chase';
          } else {
            adviceLine.textContent=counter?
              '→ Try '+counter+' to same location — speed change may generate more swings':
              '→ Vary location within safe zones for '+top.pk;
          }
        }
        box.appendChild(adviceLine);
        counterTab.appendChild(box);
      });
      // ── Save recommendations for evolution tracking ──
      const newRecs=[];
      twoStrikeCounts.forEach(function(ct){
        const top=topInCount(ct);
        const fr=finishRate(ct);
        if(top&&fr<50){
          const counter=getBestCounterPitch(top.pk,top.pk,cpArsenal);
          if(counter) newRecs.push({count:ct,issue:top.pk+' '+top.pct+'%',suggestion:counter,games:cpGames.length,date:Date.now()});
        }
      });
      try{
        localStorage.setItem('pitchseq-counter-history',JSON.stringify({
          generatedAt:Date.now(),
          gamesAnalyzed:cpGames.length,
          recommendations:newRecs
        }));
      }catch(e){}
      // ── Generate button for settings access ──
      const cpBtn=document.createElement('button');
      cpBtn.style.cssText='width:100%;margin-top:16px;padding:10px;border-radius:6px;'
        +'border:1px solid #7c3aed;background:#f5f3ff;color:#7c3aed;'
        +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;cursor:pointer;';
      cpBtn.textContent='EXPORT COUNTER REPORT TO PDF';
      cpBtn.onclick=function(){
        try{
          const exportData={
            tab:'counter',
            games:cpGames,
            profile:cpProfile,
            generatedAt:Date.now()
          };
          localStorage.setItem('pitchseq-report-export',JSON.stringify(exportData));
          setTimeout(function(){ window.open('report.html?tab=counter','_blank'); },150);
        }catch(e){alert('Could not export counter report.');}
      };
      counterTab.appendChild(cpBtn);
    }
  }catch(e){
    const cpErr=document.createElement('div');
    cpErr.style.cssText='padding:20px;color:#991b1b;font-size:11px;';
    cpErr.textContent='Error loading counter plan: '+e.message;
    counterTab.appendChild(cpErr);
  }

  overlay.appendChild(card);
  document.body.appendChild(overlay);
}
function resetPitchCount(){
  totalPitchCount=0;
  totalStrikeouts=0;
  totalWalks=0;
  totalHits=0;
  fatigueWarningShown=false;
  updateFatigueUI();
  applyFatigueToVelocity();
}

function getGradientStrikeProb(zoneKey,baseStrikeProb){
  const ump=getUmpireSetting();
  if(!ump.gradientEnabled) return baseStrikeProb;

  // Get distance from zone center (0=dead center, 1=outer edge)
  const borderDist=getZoneBorderDistance(zoneKey);

  // Gradient ball probability scales with distance from center
  // Dead center: 0% extra ball chance
  // Outer edge: gradientBallProb% extra ball chance
  const gradientBallChance=borderDist*ump.gradientBallProb;

  // Apply homer bias — extra penalty for pitcher on borderline calls
  let homerPenalty=0;
  if(ump.homerBias){
    homerPenalty=borderDist*0.15;
  }

  // Final strike probability reduced by gradient and homer penalty
  const adjustedStrikeProb=Math.max(0,baseStrikeProb-gradientBallChance-homerPenalty);

  return adjustedStrikeProb;
}

function toggleSimMode(){
  simMode=!simMode;
  const b=document.getElementById('simbtn');
  b.textContent=simMode?'SIM MODE ON':'SIM MODE OFF';
  b.classList.toggle('on',simMode);
  // Show tunnel reminder every time sim mode turns ON and tunnel is OFF
  if(simMode&&typeof tunnelOn!=='undefined'&&!tunnelOn){
    const existing=document.getElementById('tunnel-reminder-toast');
    if(existing) existing.remove();
    const toast=document.createElement('div');
    toast.id='tunnel-reminder-toast';
    toast.style.cssText='position:fixed;top:70px;left:50%;transform:translateX(-50%);'
      +'background:#0a1628;border:1.5px solid #CCBB44;color:#CCBB44;'
      +'padding:10px 16px;border-radius:8px;font-size:10px;font-weight:700;'
      +'letter-spacing:0.5px;z-index:9999;display:flex;align-items:center;'
      +'gap:10px;box-shadow:0 2px 16px rgba(0,0,0,0.5);max-width:320px;';
    toast.innerHTML='<span>💡 TUNNEL VISION IS OFF — toggle TUNNEL ON to see pitch tunnels as you pitch</span>'
      +'<button onclick="document.getElementById(\'tunnel-reminder-toast\').remove();" '
      +'style="background:transparent;border:0.5px solid #CCBB44;color:#CCBB44;'
      +'padding:2px 8px;border-radius:4px;cursor:pointer;font-size:9px;'
      +'font-family:\'DM Mono\',monospace;flex-shrink:0;">OK</button>';
    document.body.appendChild(toast);
    // Auto dismiss after 6 seconds
    setTimeout(function(){
      const t=document.getElementById('tunnel-reminder-toast');
      if(t) t.remove();
    },6000);
  }
  batterType='RANDOM';
  secretBatterType='';
  batterRevealed=false;
  pitchesInAtBat=0;
  const bt=document.getElementById('battertype');
  if(bt) bt.value='GENERIC';
  setGameSituation('NEUTRAL');
  setUmpireQuality('GOOD');
  if(!simMode){
    unlockThrowButton();
    runners={first:false,second:false,third:false};
    totalScore=0;
    inningHits=0;
    scoreboardData=[];
    pendingRunnerUpdate=null;
    closeDiamondModal();
    // Reset fatigue and game stats when sim mode is turned off
    totalPitchCount=0;
    totalStrikeouts=0;
    totalWalks=0;
    totalHits=0;
    fatigueWarningShown=false;
    pulledPitchers=[];
    updateFatigueUI();
  }
  updateSimPanelVisibility();
  if(simMode){
    if(typeof applyFatigueToVelocity==='function')applyFatigueToVelocity();
    // Away game: show opener before first pitch
    // debug removed
    if(!isHomeTeam&&!window.tutorialActive){
      // Generate away team's first at-bat runs
      setTimeout(function(){
        showAwayGameOpener(function(){
          // After dismissing, show team runs notification
          const awayRuns=Math.floor(Math.random()*3);
          teamScore+=awayRuns;
          const msg=awayRuns===0?
            'Your team did not score.':
            awayRuns===1?'Your team scored 1 run!':
            'Your team scored '+awayRuns+' runs!';
          showTeamRunsNotification(msg,function(){
            updateSimStatBar();
          });
        });
      },300);
    }
  } else if(typeof pitch!=='undefined'&&pitch&&typeof applyPitchVelocity==='function'){
    applyPitchVelocity(pitch);
  }
  updateSimStatBar();
  saveSimState();
}

function updateSimPanelVisibility(){
  const wrap=document.getElementById('simpanelwrap');
  if(!wrap)return;
  wrap.style.display=simMode?'block':'none';
  const btw=document.getElementById('battertypewrap');
  if(btw) btw.style.display=simMode?'block':'none';
  const blw=document.getElementById('batterlevelwrap');
  if(blw) blw.style.display=simMode?'block':'none';
  const sw=document.getElementById('situationwrap');
  if(sw) sw.style.display=simMode?'block':'none';
  const uw=document.getElementById('umpirewrap');
  if(uw) uw.style.display=simMode?'block':'none';
  const di=document.getElementById('diamondicon');
  if(di) di.style.display=simMode?'inline-flex':'none';
  if(!simMode){
    const sbb=document.getElementById('simnewbatterbtn');
    if(sbb) sbb.style.display='none';
  }
  const fw=document.getElementById('fatiguewrap');
  if(fw) fw.style.display=simMode?'block':'none';
  if(simMode) updateFatigueUI();
}

function hideSimAdvanceButton(){
  const btn=document.getElementById('simnewbatterbtn');
  if(btn) btn.style.display='none';
}
function showSimAdvanceButton(){
  if(!simMode) return;
  setTimeout(()=>{
    openDiamondModal();
    // Auto-advance to next batter if not an inning break
    if(!simInningBreak){
      setTimeout(function(){
        // Only auto-advance if modal is still showing and no inning break
        if(atBatOver&&!simInningBreak){
          handleNewBatter();
        }
      },3000);
    }
  },2200);
}

function lockThrowButton(){
  atBatOver=true;
  const btn=document.getElementById('throwbtn');
  if(!btn)return;
  btn.disabled=true;
  btn.style.opacity='0.4';
  btn.style.cursor='not-allowed';
  btn.textContent='NEW BATTER REQUIRED';
}

function unlockThrowButton(){
  atBatOver=false;
  const btn=document.getElementById('throwbtn');
  if(!btn)return;
  btn.disabled=false;
  btn.style.opacity='1';
  btn.style.cursor='pointer';
  btn.textContent='THROW';
}

function showBatterHandednessNotification(handedness){
  dismissBatterHandednessNotification();
  const toast=document.createElement('div');
  toast.id='batter-handedness-toast';
  toast.style.cssText=`
    position:fixed;
    top:70px;
    left:50%;
    transform:translateX(-50%);
    background:#1a1a2e;
    border:1.5px solid ${handedness==='RHB'?'#4ade80':'#f87171'};
    color:${handedness==='RHB'?'#4ade80':'#f87171'};
    padding:12px 32px;
    border-radius:8px;
    font-size:13px;
    font-weight:600;
    letter-spacing:0.08em;
    z-index:9999;
    pointer-events:none;
    box-shadow:0 2px 16px rgba(0,0,0,0.5);
  `;
  const displayHand=handedness==='RHB'?'LHB':'RHB';
  toast.textContent='CHANGE BATTER TO '+displayHand;
  document.body.appendChild(toast);
}

function dismissBatterHandednessNotification(){
  const existing=document.getElementById('batter-handedness-toast');
  if(existing) existing.remove();
}

function handleNewBatter(){
  dismissBatterHandednessNotification();
  lastSimDiamondBadgeText=null;
  pendingRunnerUpdate=null;
  unlockThrowButton();
  cancelSimScheduledClear();
  let startedNewInning=false;
  ballCount=0;strikeCount=0;renderCount();
  simClearSequenceOnly();
  pitchesInAtBat=0;
  lastPitchSpeed=0;
  batterRevealed=false;
  if(batterType==='RANDOM'){
    const pool=['GENERIC','FREE_SWINGER','PATIENT','LOW_BALL','HIGH_BALL','PULL'];
    secretBatterType=pool[Math.floor(Math.random()*pool.length)];
  }else{
    secretBatterType='';
  }
  // Handedness diversity — fires for ALL batter types not just RANDOM
  // Weight against repeating same handedness consecutively
  const currentHand=(typeof batter!=='undefined'&&batter==='LHB')?'LHB':'RHB';
  const repeatProb=0.35; // 35% chance same hand, 65% chance switch
  const randomHand=Math.random()<repeatProb?currentHand:
    (currentHand==='RHB'?'LHB':'RHB');
  // Auto-flip Mr. OG to correct handedness
  if(typeof setBatter==='function'){
    setBatter(randomHand);
  } else {
    // Fallback: show notification if setBatter not available
    if(randomHand!==currentHand){
      showBatterHandednessNotification(randomHand);
    }
  }
  hideSimAdvanceButton();
  if(typeof onNewBatter==='function') onNewBatter();
  if(simInningBreak){
    startedNewInning=true;
    handleNewInning();
    clearSimStateSession();
  }
  updateSimStatBar();
  if(!startedNewInning) saveSimState();
}
function onSimAdvanceClick(){handleNewBatter();}

function getInningCap(){
  const profile=typeof getProfile==='function'?getProfile():null;
  const ag=profile?profile.ageGroup:'hsvar';
  const caps={rec10:6,rec12:6,hsrec:7,hsvar:7,college:9,pro:9};
  return caps[ag]||9;
}
function showInningCapModal(situation){
  const existing=document.getElementById('inning-cap-modal');
  if(existing) existing.remove();
  const overlay=document.createElement('div');
  overlay.id='inning-cap-modal';
  overlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
    +'z-index:10500;background:rgba(5,8,18,0.97);display:flex;'
    +'align-items:center;justify-content:center;';
  const card=document.createElement('div');
  card.style.cssText='background:#0a1628;border-radius:12px;padding:28px 24px;'
    +'max-width:340px;width:90%;text-align:center;border:2px solid #06b6d4;';
  let html='';
  if(situation==='tie'){
    html='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:28px;'
      +'color:#06b6d4;letter-spacing:3px;margin-bottom:8px;">EXTRA INNINGS</div>'
      +'<div style="font-size:10px;color:#e8f4fd;margin-bottom:16px;line-height:1.6;">'
      +'The game is tied after regulation. Do you want to continue with this pitcher or end their outing?</div>'
      +'<div style="display:flex;gap:10px;justify-content:center;">'
      +'<button id="inning-cap-continue" style="padding:10px 18px;border-radius:6px;'
      +'border:none;background:#06b6d4;color:#fff;font-family:\'Bebas Neue\',sans-serif;'
      +'font-size:14px;letter-spacing:2px;cursor:pointer;">CONTINUE PITCHING</button>'
      +'<button id="inning-cap-end" style="padding:10px 18px;border-radius:6px;'
      +'border:1px solid #991b1b;background:transparent;color:#f87171;'
      +'font-family:\'Bebas Neue\',sans-serif;font-size:14px;letter-spacing:2px;'
      +'cursor:pointer;">END GAME</button>'
      +'</div>';
  } else if(situation==='win'){
    html='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:28px;'
      +'color:#166534;letter-spacing:3px;margin-bottom:8px;">WALK-OFF WIN!</div>'
      +'<div style="font-size:10px;color:#e8f4fd;margin-bottom:6px;line-height:1.6;">'
      +'Your team wins! Game over after '+inningNumber+' innings.</div>'
      +'<div style="font-size:24px;font-family:\'Bebas Neue\',sans-serif;color:#4ade80;margin-bottom:16px;">'
      +teamScore+' — '+totalScore+'</div>'
      +'<button id="inning-cap-end" style="padding:10px 24px;border-radius:6px;'
      +'border:none;background:#166534;color:#fff;font-family:\'Bebas Neue\',sans-serif;'
      +'font-size:14px;letter-spacing:2px;cursor:pointer;">END GAME</button>';
  } else if(situation==='loss'){
    html='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:28px;'
      +'color:#991b1b;letter-spacing:3px;margin-bottom:8px;">GAME OVER</div>'
      +'<div style="font-size:10px;color:#e8f4fd;margin-bottom:6px;line-height:1.6;">'
      +'Regulation complete after '+inningNumber+' innings.</div>'
      +'<div style="font-size:24px;font-family:\'Bebas Neue\',sans-serif;color:#f87171;margin-bottom:16px;">'
      +teamScore+' — '+totalScore+'</div>'
      +'<button id="inning-cap-end" style="padding:10px 24px;border-radius:6px;'
      +'border:none;background:#991b1b;color:#fff;font-family:\'Bebas Neue\',sans-serif;'
      +'font-size:14px;letter-spacing:2px;cursor:pointer;">END GAME</button>';
  }
  card.innerHTML=html;
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  const contBtn=document.getElementById('inning-cap-continue');
  if(contBtn) contBtn.onclick=function(){
    overlay.remove();
    handleNewInning();
  };
  const endBtn=document.getElementById('inning-cap-end');
  if(endBtn) endBtn.onclick=function(){
    overlay.remove();
    // Flush current at-bat pitches to gameSeq before saving
    if(typeof simClearSequenceOnly==='function') simClearSequenceOnly();
    if(typeof endGame==='function') endGame();
  };
}
function handleNewInning(){
  simInningBreak=false;
  inningStrikePitches=0; // reset on new inning
  resetRunners();
  outCount=0;
  // Check inning cap before incrementing
  const cap=getInningCap();
  // Determine if this is the end of a full inning
  // simHalfTop is still the CURRENT half before flip
  // If simHalfTop===false we just finished the bottom half
  // If simHalfTop===true we just finished the top half
  const justFinishedBottom=!simHalfTop;
  const justFinishedTop=simHalfTop;
  if(justFinishedBottom&&inningNumber>=cap){
    // End of regulation
    if(teamScore>totalScore){
      showInningCapModal('win');
      return;
    } else if(teamScore===totalScore){
      showInningCapModal('tie');
      return;
    } else {
      showInningCapModal('loss');
      return;
    }
  }
  // Also check top of final inning — if away team is way ahead
  // and home team has no realistic chance (optional future enhancement)
  inningNumber++;
  simHalfTop=!simHalfTop;
}

function addSimOutCore(){
  outCount++;
  // Reset inning strike counter between batters (not between innings)
  // Keep accumulating within the inning for immaculate inning detection
  if(outCount>=3){
    outCount=3;
    simInningBreak=true;
    simInningLogPending=true;
  }
  updateSimStatBar();
  saveSimState();
}

function pickWeightedTable(table){
  const total=table.reduce((s,e)=>s+e.weight,0);
  if(total<=0)return table[0].outcome;
  let r=Math.random()*total;
  for(let i=0;i<table.length;i++){r-=table[i].weight;if(r<=0)return table[i].outcome;}
  return table[table.length-1].outcome;
}
function pickWeightedRecord(obj){
  const entries=Object.keys(obj).map(k=>({outcome:k,weight:Math.max(0,obj[k])}));
  return pickWeightedTable(entries);
}

function simSpritePalette(tag){
  if(['STRIKE','SWING & MISS','STRIKEOUT','GROUND OUT','POP FLY','CALLED STRIKE'].includes(tag))
    return {bg:'#12321f',bd:'#4ade80',fg:'#86efac',dark:'#14532d'};
  if(['BALL','WALK','CALLED BALL'].includes(tag))
    return {bg:'#2a1010',bd:'#f87171',fg:'#fecaca',dark:'#7f1d1d'};
  if(tag==='BATTER REVEALED')
    return {bg:'#3a2f08',bd:'#fde047',fg:'#fde68a',dark:'#451a03'};
  if(tag==='FOUL'||tag==='FOUL (PULLED)'||
    tag==='FOUL (LATE)'||tag==='FOUL (STRAIGHT BACK)')
    return {bg:'#2a2208',bd:'#facc15',fg:'#fef08a',dark:'#422006'};
  if(tag==='CHECK SWING')
    return {bg:'#1a1a2a',bd:'#a78bfa',fg:'#ede9fe',dark:'#2e1065'};
  if(tag==='SINGLE')
    return {bg:'#2b1808',bd:'#fb923c',fg:'#ffedd5',dark:'#431407'};
  if(['DOUBLE','TRIPLE'].includes(tag))
    return {bg:'#0f172a',bd:'#60a5fa',fg:'#dbeafe',dark:'#1e3a5f'};
  if(tag==='HOME RUN')
    return {bg:'#1e1033',bd:'#c084fc',fg:'#f3e8ff',dark:'#3b0764'};
  if(tag==='INNING OVER')
    return {bg:'#1a1500',bd:'#eab308',fg:'#fef9c3',dark:'#451a03'};
  return {bg:'#12321f',bd:'#4ade80',fg:'#86efac',dark:'#14532d'};
}

function getFoulTypeLabel(foulType){
  if(foulType==='PULLED') return 'FOUL (PULLED)';
  if(foulType==='LATE') return 'FOUL (LATE)';
  if(foulType==='STRAIGHT_BACK') return 'FOUL (STRAIGHT BACK)';
  return 'FOUL';
}

function addSimLogEntry(line,tag,prominent){
  simLog.push({line,tag,prominent:!!prominent});
  if(simLog.length>6) simLog=simLog.slice(simLog.length-6);
  updateSimLogUI();
  saveSimState();
  if(tag==='BATTER REVEALED'&&typeof onBatterRevealed==='function') onBatterRevealed(secretBatterType);
}
function pushSimInningOver(){
  simLog.push({line:'',tag:'INNING OVER'});
  if(simLog.length>6) simLog=simLog.slice(simLog.length-6);
  updateSimLogUI();
  saveSimState();
}

function updateSimLogUI(){
  const el=document.getElementById('simlog');
  if(!el)return;
  if(!simLog.length){el.innerHTML='<div class="simitem">No simulation outcomes yet.</div>';return;}
  el.innerHTML='';
  simLog.forEach(item=>{
    const d=document.createElement('div');
    d.className='simitem'+(item.prominent?' simitem-prominent':'');
    if(item.tag==='INNING OVER'){
      const chip=document.createElement('span');
      chip.className='simtag sim-l-inning';
      chip.textContent='INNING OVER';
      d.appendChild(chip);
      el.appendChild(d);
      return;
    }
    if(item.tag==='BATTER REVEALED'){
      const chip=document.createElement('span');
      chip.className='simtag sim-l-reveal';
      chip.textContent=item.line||'BATTER REVEALED';
      d.appendChild(chip);
      el.appendChild(d);
      return;
    }
    const segs=item.line.split(' → ');
    const p0=document.createElement('span');
    p0.className='simline-rest';
    p0.textContent=(segs[0]||'')+' → ';
    const p1=document.createElement('span');
    const pal=simSpritePalette(item.tag);
    const isLight=document.body.getAttribute('data-theme')==='light';
    p1.style.color=isLight?pal.dark:pal.fg;
    p1.style.fontWeight='600';
    p1.textContent=segs[1]||item.tag;
    d.appendChild(p0);
    d.appendChild(p1);
    el.appendChild(d);
  });
}

function updateSimStatBar(){
  const half=simHalfTop?'↑':'↓';
  document.getElementById('siminning').textContent=inningNumber+' '+half;
  const o=Math.min(3,Math.max(0,outCount));
  for(let i=0;i<3;i++){
    const el=document.getElementById('simdot'+i);
    if(el) el.classList.toggle('filled',i<o);
  }
  const scoreEl=document.getElementById('simscore');
  if(scoreEl) scoreEl.textContent=totalScore;
  const teamScoreEl=document.getElementById('simteamscore');
  if(teamScoreEl) teamScoreEl.textContent=teamScore;
  const teamLabelEl=document.getElementById('teamlabel');
  const oppLabelEl=document.getElementById('opplabel');
  if(teamLabelEl) teamLabelEl.textContent=isHomeTeam?'HOME':'AWAY';
  if(oppLabelEl) oppLabelEl.textContent=isHomeTeam?'AWAY':'HOME';
  updateDiamondIcon();
}

function updateDiamondIcon(){
  const f=document.getElementById('runfirst');
  const s=document.getElementById('runsecond');
  const t=document.getElementById('runthird');
  if(f) f.classList.toggle('occupied',runners.first);
  if(s) s.classList.toggle('occupied',runners.second);
  if(t) t.classList.toggle('occupied',runners.third);
}

function suggestRunnerAdvancement(hitType){
  let newRunners={first:false, second:false, third:false};
  let runsScored=0;

  if(hitType==='HOME RUN'){
    runsScored=(runners.first?1:0)+(runners.second?1:0)+(runners.third?1:0)+1;
    newRunners={first:false, second:false, third:false};
  } else if(hitType==='TRIPLE'){
    runsScored=(runners.first?1:0)+(runners.second?1:0)+(runners.third?1:0);
    newRunners={first:false, second:false, third:true};
  } else if(hitType==='DOUBLE'){
    runsScored=(runners.second?1:0)+(runners.third?1:0);
    newRunners={first:false, second:true, third:runners.first};
  } else if(hitType==='SINGLE'){
    runsScored=(runners.third?1:0);
    newRunners={
      first:true,
      second:runners.first,
      third:runners.second
    };
  }

  return {newRunners, runsScored};
}

function applyHitToRunners(hitType){
  const {newRunners, runsScored}=suggestRunnerAdvancement(hitType);
  pendingRunnerUpdate={newRunners, runsScored, hitType};
  runners=newRunners;
  totalScore+=runsScored;
  inningRunsAllowed+=runsScored;
  inningHits++;
  updateSimStatBar();
}

function applyWalkToRunners(){
  let runsScored=0;
  let newRunners={first:false, second:false, third:false};

  if(runners.first && runners.second && runners.third){
    runsScored=1;
    newRunners={first:true, second:true, third:true};
  } else if(runners.first && runners.second){
    newRunners={first:true, second:true, third:true};
  } else if(runners.first){
    newRunners={first:true, second:true, third:false};
  } else {
    newRunners={first:true, second:runners.second, third:runners.third};
  }

  pendingRunnerUpdate={newRunners, runsScored, hitType:'WALK'};
  runners=newRunners;
  totalScore+=runsScored;
  inningRunsAllowed+=runsScored;
  updateSimStatBar();
}

function resetRunners(){
  scoreboardData.push({
    inning:inningNumber,
    hits:inningHits,
    score:totalScore
  });
  runners={first:false,second:false,third:false};
  inningHits=0;
  updateSimStatBar();
  updateDiamondUI();
}

function cancelSimScheduledClear(){if(simClearTimer){clearTimeout(simClearTimer);simClearTimer=null;}}
function simClearSequenceOnly(){
  // Accumulate pitches into gameSeq before clearing seq
  if(typeof seq!=='undefined'&&seq.length){
    gameSeq=gameSeq.concat(seq.map(function(p){
      // Preserve lightweight tunnel metadata, strip heavy 3D points
      const td=p.tunnelData;
      const tunnelMeta=td&&td.detected?{
        detected:true,
        length:td.length,
        prevPk:td.prevPk,
        prevSpd:td.prevSpd,
        prevIndex:td.prevIndex,...tunnelMetaC6(td) // C6
      }:{detected:false,inTunnel:!!(td&&td.inTunnel)}; // C6
      return Object.assign({},p,{pts3d:null,tunnelData:tunnelMeta});
    }));
  }
  seq=[];pathObjs.forEach(o=>removeObj(o));pathObjs=[];landObjs.forEach(o=>scene.remove(o));landObjs=[];clearTunnels();updateSeqUI();refreshGhost();
  if(simMode){ballCount=0;strikeCount=0;renderCount();}
  if(typeof applyAnchorHighlight==='function') applyAnchorHighlight();
  saveSimState();
}
function scheduleSimSequenceClear(ms){
  cancelSimScheduledClear();
  simClearTimer=setTimeout(()=>{simClearTimer=null;simClearSequenceOnly();},ms);
}

function renderCount(){
  pitchCount=ballCount+'-'+strikeCount;
  document.getElementById('bnum').textContent=ballCount;
  document.getElementById('snum').textContent=strikeCount;
  const bnumInline=document.getElementById('bnum-inline');
  const snumInline=document.getElementById('snum-inline');
  if(bnumInline) bnumInline.textContent=ballCount;
  if(snumInline) snumInline.textContent=strikeCount;
  const cd=document.getElementById('countdisp');
  cd.textContent=pitchCount;
  cd.style.borderColor=PITCHER_COUNTS.includes(pitchCount)?'#4ade80':HITTER_COUNTS.includes(pitchCount)?'#f87171':'#3a5a7a';
  cd.style.color=PITCHER_COUNTS.includes(pitchCount)?'#4ade80':HITTER_COUNTS.includes(pitchCount)?'#f87171':'#5a8aaa';
}

function adjCount(type,delta){
  if(type==='b') ballCount=Math.max(0,Math.min(3,ballCount+delta));
  else strikeCount=Math.max(0,Math.min(2,strikeCount+delta));
  renderCount();
}

function isEdgeOrCornerZone(zk){return EDGE8_ZONE_KEYS.includes(zk);}
function getEffectiveBatterType(){if(batterType==='RANDOM') return secretBatterType||'GENERIC'; return batterType;}
function getBatterSimLogLabel(){
  const m={GENERIC:'GENERIC',FREE_SWINGER:'FREE SWINGER',PATIENT:'PATIENT',LOW_BALL:'LOW BALL HITTER',HIGH_BALL:'HIGH BALL HITTER',PULL:'PULL HITTER'};
  return m[getEffectiveBatterType()]||'GENERIC';
}

function getBatterLevelConfig(){
  return BATTER_LEVELS[batterLevel]||BATTER_LEVELS.rec12;
}

function getSpeedDiffModifier(currentSpeed){
  if(lastPitchSpeed===0) return 0;
  const diff=Math.abs(lastPitchSpeed-currentSpeed);
  if(diff===0) return 0;

  // Get base bonus from table
  let baseBonus=0;
  for(let i=SPEED_DIFF_MODIFIERS.length-1;i>=0;i--){
    if(diff>=SPEED_DIFF_MODIFIERS[i].minDiff){
      baseBonus=SPEED_DIFF_MODIFIERS[i].swingMissBonus;
      break;
    }
  }

  // Apply level scaling
  const lvlScale=(typeof SPEED_DIFF_LEVEL_SCALE!=='undefined'&&SPEED_DIFF_LEVEL_SCALE[batterLevel])||0.50;

  // Apply direction multiplier
  // lastPitchSpeed > currentSpeed means we went fast → slow (fastball to breaking ball)
  // lastPitchSpeed < currentSpeed means we went slow → fast (breaking ball to fastball)
  let dirMult=1.0;
  if(typeof SPEED_DIFF_DIRECTION!=='undefined'){
    dirMult=lastPitchSpeed>currentSpeed?
      SPEED_DIFF_DIRECTION.fastToBraking:
      SPEED_DIFF_DIRECTION.breakingToFast;
  }

  const finalBonus=baseBonus*lvlScale*dirMult;

  // debug removed

  return finalBonus;
}

function getVelocityModifiers(speed,pitchKey){
  const lvl=getBatterLevelConfig();
  const min=lvl.velocityRange.min;
  const max=lvl.velocityRange.max;

  if(speed>max){
    const excessMph=speed-max;
    const bonus=Math.min(0.35,excessMph*0.008);
    return {swingMissBonus:bonus+lvl.aboveRangeSwingMiss,contactBonus:0};
  }

  if(speed<min){
    const deficitMph=min-speed;
    const scaledBonus=Math.min(0.90,deficitMph*0.025);
    return {swingMissBonus:0,contactBonus:scaledBonus};
  }

  return {swingMissBonus:0,contactBonus:0};
}

function getBreakingBallModifier(pitchKey){
  if(!BREAKING_BALL_KEYS.includes(pitchKey)) return {swingMissBonus:0};
  const lvl=getBatterLevelConfig();
  return {swingMissBonus:(1-lvl.breakingBallRecognition)*0.20};
}

function getMLVelocityMultiplier(){
  if(!window._mlWeights||!window._mlWeights.velocityProfile) return 1;
  const vp=window._mlWeights.velocityProfile;
  const confidence=window._mlWeights.confidence||0;
  if(confidence<0.15) return 1;
  // Get current pitch speed from UI
  const spdEl=document.getElementById('spd');
  const currentSpeed=spdEl?parseInt(spdEl.value,10)||0:0;
  if(!currentSpeed) return 1;
  const maxVelo=vp.maxVelocity||75;
  const currentPct=currentSpeed/maxVelo;
  const learnedMeanPct=vp.allPitches.meanPct||0.9;
  const diff=currentPct-learnedMeanPct;
  // Faster than learned average → batter fooled → harder to hit
  // Slower than learned average → batter catches up → easier to hit
  let veloMult=1;
  if(diff>0.05){
    // Significantly faster than normal — batter is early
    veloMult=Math.max(0.7,1-diff*confidence*1.5);
  } else if(diff<-0.05){
    // Significantly slower than normal — batter catches up
    veloMult=Math.min(1.7,1+Math.abs(diff)*confidence*1.5);
  }
  // Apply velocity variation reward
  // High variation score = pitcher is deceptive with speed = batter contact penalty
  const varReward=vp.velocityVariation?vp.velocityVariation.rewardMultiplier:1;
  // Apply fatigue curve adaptation
  // Batter learns pitcher gets slower late — adjusts timing proactively
  const fatigue=vp.fatigueCurve;
  let fatigueMult=1;
  if(fatigue&&typeof totalPitchCount!=='undefined'){
    const pitchPct=totalPitchCount/Math.max(1,(vp.allPitches.count/Math.max(1,window._mlWeights.gamesAnalyzed)));
    if(pitchPct>0.66&&fatigue.totalDropPct>0.05){
      // Late game — batter knows velocity will drop, adjusts timing
      fatigueMult=Math.min(1.4,1+fatigue.totalDropPct*confidence*2);
    }
  }
  return Math.max(0.6,Math.min(1.8,veloMult*varReward*fatigueMult));
}
function getMLZoneMultiplier(zk){
  // Returns a multiplier based on ML learned zone tendencies
  // Hot zones get higher multiplier — batter looks there more
  if(!window._mlWeights||!window._mlWeights.zoneWeights) return 1;
  const confidence=window._mlWeights.confidence||0;
  if(confidence<0.15) return 1; // not enough data yet
  const zoneWeight=window._mlWeights.zoneWeights[zk]||1;
  // Blend: at confidence 0.15 → 15% ML influence, at 0.85 → 85% ML influence
  // Zone weight > 1 means pitcher goes here often → batter anticipates → harder to fool
  // Zone weight < 1 means pitcher rarely goes here → batter less ready → easier
  const mlMult=zoneWeight>1?
    1+(zoneWeight-1)*confidence: // hot zone: batter more ready
    1-(1-zoneWeight)*confidence; // cold zone: batter less ready
  return Math.max(0.25,Math.min(2.8,mlMult));
}
function getMLCountMultiplier(zk,strikes){
  // Returns multiplier based on ML learned count tendencies
  if(!window._mlWeights||!window._mlWeights.countWeights) return 1;
  const confidence=window._mlWeights.confidence||0;
  if(confidence<0.15) return 1;
  const count=ballCount+'-'+strikes;
  const countData=window._mlWeights.countWeights[count];
  if(!countData) return 1;
  // Current pitch being thrown
  const currentPitch=typeof pitch!=='undefined'?pitch:'4FB';
  const pitchProb=countData[currentPitch]||0;
  // If pitcher throws this pitch often in this count, batter is more ready
  // pitchProb > 0.5 means very predictable → batter anticipates → higher swing mult
  // pitchProb < 0.2 means unpredictable → batter less ready → lower swing mult
  const mlMult=pitchProb>0.5?
    1+(pitchProb-0.5)*confidence*2: // predictable: batter more ready
    pitchProb<0.2?
    Math.max(0.6,1-(0.2-pitchProb)*confidence*2): // unpredictable: batter less ready
    1;
  return Math.max(0.6,Math.min(2.0,mlMult));
}
function getBatterSwingMultiplier(zk,strikes){
  const effType=getEffectiveBatterType();
  // Base multiplier from batter type
  let baseMult=1;
  if(effType==='GENERIC') baseMult=1;
  else if(effType==='FREE_SWINGER') baseMult=2;
  else if(effType==='PATIENT') baseMult=strikes===0?0.55:strikes===1?0.65:0.88;
  else if(effType==='LOW_BALL'){
    if(['BOT-EDG','BL-CRN','BR-CRN'].includes(zk)) baseMult=1.8;
    else if(['TOP-EDG','TL-CRN','TR-CRN'].includes(zk)) baseMult=0.5;
    else baseMult=1;
  }
  else if(effType==='HIGH_BALL'){
    if(['TOP-EDG','TL-CRN','TR-CRN'].includes(zk)) baseMult=1.8;
    else if(['BOT-EDG','BL-CRN','BR-CRN'].includes(zk)) baseMult=0.5;
    else baseMult=1;
  }
  else if(effType==='PULL'){
    const pullR=['LFT-EDG','BL-CRN','TL-CRN'],oppR=['RGT-EDG','BR-CRN','TR-CRN'];
    const pullL=['RGT-EDG','BR-CRN','TR-CRN'],oppL=['LFT-EDG','BL-CRN','TL-CRN'];
    if(batter==='RHB'){
      if(pullR.includes(zk)) baseMult=1.9;
      else if(oppR.includes(zk)) baseMult=0.4;
      else baseMult=1;
    } else if(batter==='LHB'){
      if(pullL.includes(zk)) baseMult=1.9;
      else if(oppL.includes(zk)) baseMult=0.4;
      else baseMult=1;
    }
  }
  // Apply ML zone, count and velocity multipliers
  const mlZoneMult=ML_OLD_GAME_OFF?1:getMLZoneMultiplier(zk); // ML part 4: old ML off
  const mlCountMult=ML_OLD_GAME_OFF?1:getMLCountMultiplier(zk,strikes);
  const mlVeloMult=ML_OLD_GAME_OFF?1:getMLVelocityMultiplier();
  // Blend ML multipliers with base — cap total influence to avoid extremes
  const finalMult=baseMult*Math.max(0.5,Math.min(1.8,mlZoneMult*mlCountMult*mlVeloMult));
  return Math.max(0.2,Math.min(3.0,finalMult));
}

function getChaseZoneSwingProbability(strikes){
  const lvl=getBatterLevelConfig();
  const baseChase=lvl.chaseSwing[strikes]||lvl.chaseSwing[2];
  const effType=getEffectiveBatterType();
  let typeMult=1;
  if(effType==='PATIENT') typeMult=strikes===0?0.55:strikes===1?0.65:0.88;
  if(effType==='FREE_SWINGER') typeMult=1.4;
  const sitMod=getSituationModifier();
  const prob=Math.min(0.97,baseChase*typeMult*sitMod.chaseSwingMult);
  if(gameSituation==='BEHIND'){
    const neutralProb=baseChase*typeMult*1.0;
    const finalProb=Math.min(0.97,Math.max(prob,neutralProb+0.15));
    return finalProb;
  }
  if(gameSituation==='AHEAD'){
    const neutralProb=baseChase*typeMult*1.0;
    const finalProb=Math.min(neutralProb,prob);
    return finalProb;
  }
  return prob;
}

function getChaseZoneOutcome(zoneKey,strikesNow,roleVal,bdVal,countVal,strikesAtStart,speed,pitchKey){
  const effSpeed=typeof speed==='number'?speed:parseInt((document.getElementById('spd')||{}).value,10)||0;
  const effPitchKey=pitchKey||pitch;


  // Below velocity floor — higher level batters recognize slow pitch and lay off chase zones
  let pSwing=anticSwing(getChaseZoneSwingProbability(strikesNow),0.97); // A6 part 4
  if(isBelowVelocityFloor(effSpeed,effPitchKey)){
    const chaseReduction={
      rec10:1.0,rec12:1.0,    // young batters still chase regardless
      club10:0.90,club12:0.85,
      comp13:0.75,
      hsjv:0.60,
      hsvar:0.45,
      college:0.25,
      pro:0.10                  // pro batters almost never chase a slow pitch off plate
    };
    const reduction=chaseReduction[batterLevel]||0.75;
    pSwing=pSwing*reduction;
  }

  if(Math.random()<pSwing){
    const w=buildSimWeights(zoneKey,roleVal,bdVal,countVal,effSpeed,effPitchKey);
    delete w.BALL;
    Object.keys(w).forEach(k=>{w[k]=Math.max(1,w[k]);});
    let raw=pickWeightedRecord(w);
    raw=getContactSubOutcome(raw);
    return applySimCountOutcome(raw,strikesAtStart);
  }else{
    // Batter takes chase pitch — always ball regardless of umpire
    return applySimCountOutcome('BALL',strikesAtStart);
  }
}

function getEdgeZoneOutcome(zoneKey,strikesNow,roleVal,bdVal,countVal,strikesAtStart,speed,pitchKey){
  const sitMod=getSituationModifier();
  const baseSwing=(strikesNow===0?0.15:strikesNow===1?0.30:0.70)*sitMod.edgeSwingMult;
  const edgeTypeMult=getBatterSwingMultiplier(zoneKey,strikesNow);
  const effSpeed=typeof speed==='number'?speed:parseInt((document.getElementById('spd')||{}).value,10)||0;
  const effPitchKey=pitchKey||pitch;


  // Below velocity floor — higher level batters sit on slow edge pitches and drive them
  // Lower level batters still struggle with edge pitches regardless of speed
  let swingMissMult=1.25;
  let weakContactMult=1.12;
  let strongContactMult=0.7;

  if(isBelowVelocityFloor(effSpeed,effPitchKey)){
    const edgeContactScale={
      rec10:1.0,rec12:1.0,
      club10:1.1,club12:1.2,
      comp13:1.3,
      hsjv:1.5,
      hsvar:1.8,
      college:2.2,
      pro:2.8
    };
    const contactScale=edgeContactScale[batterLevel]||1.3;
    // Below floor — batter times it up, more contact, less swing and miss
    swingMissMult=Math.max(0.3,1.25/contactScale);
    weakContactMult=1.12*contactScale;
    strongContactMult=0.7*contactScale;
  }

  const pSwing=anticSwing(Math.min(0.95,baseSwing*edgeTypeMult),0.95); // A6 part 4
  let outcome='';
  if(Math.random()<pSwing){
    const w=buildSimWeights(zoneKey,roleVal,bdVal,countVal,effSpeed,effPitchKey);
    w['SWING & MISS']=Math.max(1,w['SWING & MISS']*swingMissMult);
    w['WEAK CONTACT']=Math.max(1,w['WEAK CONTACT']*weakContactMult);
    w['STRONG CONTACT']=Math.max(1,w['STRONG CONTACT']*strongContactMult);
    let raw=pickWeightedRecord(w);
    raw=getContactSubOutcome(raw);
    outcome=applySimCountOutcome(raw,strikesAtStart);
  }else{
    const ump=getUmpireSetting();
    let calledStrike=false;
    if(EDGE_ZONE_KEYS.includes(zoneKey)){
      const gradientProb=getGradientStrikeProb(zoneKey,ump.edgeStrikeProb);
      calledStrike=Math.random()<gradientProb;
    }else if(CORNER_ZONE_KEYS.includes(zoneKey)){
      const gradientProb=getGradientStrikeProb(zoneKey,ump.cornerStrikeProb);
      calledStrike=Math.random()<gradientProb;
    }
    // Apply inconsistency
    if(Math.random()<ump.inconsistencyRate) calledStrike=!calledStrike;
    // Homer umpire — extra inconsistency favoring batter on close calls
    if(ump.homerBias&&Math.random()<0.12) calledStrike=false;
    const call=calledStrike?'CALLED STRIKE':'CALLED BALL';
    outcome=applySimCountOutcome(call,strikesAtStart);
  }
  return outcome;
}

function getContactSubOutcome(raw){
  if(raw==='WEAK CONTACT') return applyFoulTiming(pickWeightedTable(WEAK_CONTACT_TABLE));
  if(raw==='STRONG CONTACT') return applyFoulTiming(pickWeightedTable(STRONG_CONTACT_TABLE));
  return applyFoulTiming(raw); // B1: a foul's label comes from the batter's timing (end of file)
}

function getLocationRepetitionPenalty(zk,pitchKey){
  const nopenalty={strongMult:1.0,weakMult:1.0,swingMissMult:1.0};
  if(typeof seq==='undefined'||!seq||!seq.length) return nopenalty;

  // Knuckleball exempt from location repetition penalty
  // because the ball never goes to exactly the same spot twice due to movement
  if(pitchKey==='KN') return nopenalty;

  // Level scaling factor
  const levelScale={
    rec10:0.25,rec12:0.25,
    club10:0.40,club12:0.40,
    comp13:0.55,
    hsjv:0.65,
    hsvar:0.80,
    college:0.90,
    pro:1.00
  };
  const scale=levelScale[batterLevel]||0.55;

  // Breaking ball recognition reduction
  const lvl=getBatterLevelConfig();
  const isBreakingBall=typeof BREAKING_BALL_KEYS!=='undefined'&&BREAKING_BALL_KEYS.includes(pitchKey);
  const bbReduction=isBreakingBall?(1-lvl.breakingBallRecognition):1.0;

  // Effective scale combines level scale and breaking ball recognition
  const effectiveScale=scale*bbReduction;

  const prev=seq[seq.length-1];
  const prev2=seq.length>=2?seq[seq.length-2]:null;
  const prev3=seq.length>=3?seq[seq.length-3]:null;

  // Three consecutive pitches to same zone — severe penalty
  if(prev3&&prev3.zk===zk&&prev2&&prev2.zk===zk&&prev&&prev.zk===zk){
    return{
      strongMult:1.0+(3.0-1.0)*effectiveScale,
      weakMult:1.0+(2.0-1.0)*effectiveScale,
      swingMissMult:1.0-(1.0-0.40)*effectiveScale
    };
  }

  // Two consecutive pitches to same zone — significant penalty
  if(prev2&&prev2.zk===zk&&prev&&prev.zk===zk){
    return{
      strongMult:1.0+(2.0-1.0)*effectiveScale,
      weakMult:1.0+(1.5-1.0)*effectiveScale,
      swingMissMult:1.0-(1.0-0.60)*effectiveScale
    };
  }

  // Last pitch same zone, same pitch type — moderate penalty
  if(prev&&prev.zk===zk&&prev.pk===pitchKey){
    return{
      strongMult:1.0+(1.5-1.0)*effectiveScale,
      weakMult:1.0+(1.3-1.0)*effectiveScale,
      swingMissMult:1.0-(1.0-0.75)*effectiveScale
    };
  }

  // Last pitch same zone, different pitch type — small penalty
  if(prev&&prev.zk===zk&&prev.pk!==pitchKey){
    return{
      strongMult:1.0+(1.3-1.0)*effectiveScale,
      weakMult:1.0+(1.2-1.0)*effectiveScale,
      swingMissMult:1.0-(1.0-0.85)*effectiveScale
    };
  }

  return nopenalty;
}

function getKnuckleballModifier(speed){
  if(!speed) return {swingMissMult:1.0, strongMult:1.0, weakMult:1.0};

  const sweetSpot={
    rec10:{min:38,max:48},
    rec12:{min:40,max:50},
    club10:{min:42,max:52},
    club12:{min:44,max:54},
    comp13:{min:46,max:56},
    hsjv:{min:50,max:60},
    hsvar:{min:53,max:63},
    college:{min:57,max:67},
    pro:{min:63,max:72}
  };

  const range=sweetSpot[batterLevel]||sweetSpot.rec12;
  const levelScale={
    rec10:0.25,rec12:0.25,club10:0.35,club12:0.40,
    comp13:0.50,hsjv:0.65,hsvar:0.80,college:0.90,pro:1.00
  };
  const scale=levelScale[batterLevel]||0.55;

  // Extra penalty for aggressive batter types who swing at everything
  // Free swingers get punished more by knuckleball movement
  const effType=getEffectiveBatterType();
  const aggressiveTypeMult=effType==='FREE_SWINGER'?1.4:effType==='PULL'?1.2:1.0;

  if(speed>=range.min&&speed<=range.max){
    // Sweet spot — maximum movement, genuine difficulty for all batter types
    const swingMissMult=1.0+(1.8*scale*aggressiveTypeMult); // up to 2.52x at pro FREE_SWINGER
    const strongMult=Math.max(0.15,1.0-(0.75*scale));       // down to 0.25x at pro
    const weakMult=Math.max(0.40,1.0-(0.45*scale));         // down to 0.55x at pro
    console.log('KN DEBUG: SWEET SPOT speed=',speed,'range=',range,'scale=',scale,'swingMissMult=',swingMissMult,'strongMult=',strongMult,'batterLevel=',batterLevel,'batterType=',effType);
    return {swingMissMult, strongMult, weakMult};
  }

  if(speed>range.max){
    const excess=speed-range.max;
    const penalty=Math.min(0.50,excess*0.030)*scale;
    const mod={
      swingMissMult:Math.max(0.4,1.0-penalty*2),
      strongMult:1.0+(penalty*2.0),
      weakMult:1.0+(penalty*1.2)
    };
    console.log('KN DEBUG: TOO FAST speed=',speed,'range=',range,'penalty=',penalty,'mod=',mod,'batterLevel=',batterLevel,'batterType=',effType);
    return mod;
  }

  if(speed<range.min){
    const deficit=range.min-speed;
    const penalty=Math.min(0.70,deficit*0.040)*scale;
    const mod={
      swingMissMult:Math.max(0.2,1.0-penalty*2),
      strongMult:1.0+(penalty*3.0),
      weakMult:1.0+(penalty*2.0)
    };
    console.log('KN DEBUG: TOO SLOW speed=',speed,'range=',range,'penalty=',penalty,'mod=',mod,'batterLevel=',batterLevel,'batterType=',effType);
    return mod;
  }

  return {swingMissMult:1.0, strongMult:1.0, weakMult:1.0};
}

function getTunnelReward(pitchKey,speed){
  const noReward={swingMissMult:1.0,strongMult:1.0,weakMult:1.0,overridesRepetition:0};
  if(typeof seq==='undefined'||!seq||seq.length<2) return noReward;

  const current=seq[seq.length-1];
  if(!current||!current.tunnelData||!current.tunnelData.detected) return noReward;

  const td=current.tunnelData;

  // No reward for same pitch type tunneling
  if(td.prevPk===pitchKey) return noReward;

  // Level scaling — tunneling reward scales with batter level
  // Higher level batters are more fooled by tunneling because their timing is more precise
  const levelScale={
    rec10:0.30,rec12:0.30,
    club10:0.40,club12:0.48,
    comp13:0.58,
    hsjv:0.70,
    hsvar:0.82,
    college:0.92,
    pro:1.00
  };
  const scale=levelScale[batterLevel]||0.55;

  // Base reward from tunnel length
  let swingMissMult=1.0;
  let strongMult=1.0;
  let weakMult=1.0;
  let overridesRepetition=0;

  if(td.length>=0.80){
    // Elite tunnel
    swingMissMult=1.0+(0.80*scale);
    strongMult=Math.max(0.30,1.0-(0.50*scale));
    weakMult=Math.max(0.60,1.0-(0.25*scale));
    overridesRepetition=1.0; // fully overrides repetition penalty
  }else if(td.length>=0.60){
    // Strong tunnel
    swingMissMult=1.0+(0.50*scale);
    strongMult=Math.max(0.40,1.0-(0.35*scale));
    weakMult=Math.max(0.70,1.0-(0.18*scale));
    overridesRepetition=0.60;
  }else if(td.length>=0.30){
    // Moderate tunnel
    swingMissMult=1.0+(0.30*scale);
    strongMult=Math.max(0.55,1.0-(0.22*scale));
    weakMult=Math.max(0.80,1.0-(0.12*scale));
    overridesRepetition=0.30;
  }else{
    // Weak tunnel
    swingMissMult=1.0+(0.15*scale);
    strongMult=Math.max(0.75,1.0-(0.12*scale));
    weakMult=Math.max(0.88,1.0-(0.06*scale));
    overridesRepetition=0;
  }

  // Speed differential bonus — different speed amplifies tunnel deception
  const speedDiff=Math.abs(speed-(td.prevSpd||0));
  if(speedDiff>=8){
    const speedBonus=Math.min(0.25,speedDiff*0.008)*scale;
    swingMissMult+=speedBonus;
    strongMult=Math.max(0.20,strongMult-speedBonus*0.5);
  }

  // Hesitation bonus — if previous pitch was a tunneled breaking ball
  // and current pitch is a fastball, batter hesitates
  const FAST_KEYS=['4FB','2FB','SK','CT'];
  const BREAKING_KEYS=['CB','SL','CH','SP','SCR','EPH','SLV','SWP','FK','KC'];
  if(FAST_KEYS.includes(pitchKey)&&BREAKING_KEYS.includes(td.prevPk)){
    const hesitationBonus=0.25*scale;
    swingMissMult+=hesitationBonus;
    strongMult=Math.max(0.20,strongMult-0.10*scale);
  }

  // debug removed

  return {swingMissMult,strongMult,weakMult,overridesRepetition};
}

function getCountLocationModifier(zk,pitchKey){
  const noMod={
    strongMult:1.0,weakMult:1.0,swingMissMult:1.0,
    isCourage:false,isDanger:false,isTake:false
  };

  const ct=pitchCount;
  const effType=getEffectiveBatterType();

  // Level scaling — count leverage matters more at higher levels
  const levelScale={
    rec10:0.20,rec12:0.25,
    club10:0.32,club12:0.40,
    comp13:0.50,
    hsjv:0.62,
    hsvar:0.75,
    college:0.88,
    pro:1.00
  };
  const scale=levelScale[batterLevel]||0.55;

  // Get danger zones for this batter type and count
  // Handle PULL hitter handedness
  let typeKey=effType;
  if(effType==='PULL'){
    const currentHand=(typeof batter!=='undefined')?batter:'RHB';
    typeKey=currentHand==='LHB'?'PULL_LHB':'PULL_RHB';
  }

  const dangerTable=typeof DANGER_ZONES!=='undefined'?DANGER_ZONES:null;

  // HITTER'S COUNTS — danger zone logic
  if(HITTER_COUNTS.includes(ct)&&dangerTable){
    const zones=dangerTable[typeKey]&&dangerTable[typeKey][ct]?
      dangerTable[typeKey][ct]:
      (dangerTable['GENERIC'][ct]||[]);

    // 3-0 special case — check take probability
    if(ct==='3-0'){
      const takeProb=typeof TAKE_30_PROBABILITY!=='undefined'?
        (TAKE_30_PROBABILITY[effType]||0.55):0.55;
      if(Math.random()<takeProb){
        // Batter takes the pitch — treat as called strike/ball based on zone
        return {...noMod,isTake:true};
      }
    }

    const inDanger=zones.includes(zk);
    const neutralMult=ct==='2-0'?0.50:1.0; // 2-0 is 50% of full effect

    if(inDanger){
      // Pitcher threw into danger zone — batter sitting on this
      const dangerStrong=ct==='3-1'?
        1.0+(1.20*scale*neutralMult):  // 3-1 biggest danger
        1.0+(0.70*scale*neutralMult);  // 2-0 moderate danger
      const dangerWeak=ct==='3-1'?
        1.0+(0.60*scale*neutralMult):
        1.0+(0.35*scale*neutralMult);
      const dangerSwingMiss=ct==='3-1'?
        Math.max(0.30,1.0-(0.55*scale*neutralMult)):
        Math.max(0.50,1.0-(0.35*scale*neutralMult));

      return {
        strongMult:dangerStrong,
        weakMult:dangerWeak,
        swingMissMult:dangerSwingMiss,
        isCourage:false,
        isDanger:true,
        isTake:false
      };
    }else{
      // Pitcher threw OUTSIDE danger zone — courage pitch
      // Bigger bonus for chase zones, moderate for edges, small for opposite side
      let courageSwingMiss=1.0;
      let courageStrong=1.0;

      if(CHASE_ZONE_KEYS.includes(zk)){
        courageSwingMiss=1.0+(0.45*scale*neutralMult);
        courageStrong=Math.max(0.40,1.0-(0.40*scale*neutralMult));
      }else if(EDGE8_ZONE_KEYS.includes(zk)){
        courageSwingMiss=1.0+(0.28*scale*neutralMult);
        courageStrong=Math.max(0.55,1.0-(0.28*scale*neutralMult));
      }else{
        // Opposite side of zone from danger
        courageSwingMiss=1.0+(0.18*scale*neutralMult);
        courageStrong=Math.max(0.70,1.0-(0.18*scale*neutralMult));
      }

      return {
        strongMult:courageStrong,
        weakMult:Math.max(0.75,1.0-(0.15*scale*neutralMult)),
        swingMissMult:courageSwingMiss,
        isCourage:true,
        isDanger:false,
        isTake:false
      };
    }
  }

  // PITCHER'S COUNTS — reward sweet spot and chase zones
  if(PITCHER_COUNTS.includes(ct)){
    const inSweetSpot=typeof PITCHER_COUNT_SWEET_SPOTS!=='undefined'&&
      PITCHER_COUNT_SWEET_SPOTS.includes(zk);
    const inChaseBonus=typeof PITCHER_COUNT_CHASE_BONUS!=='undefined'&&
      PITCHER_COUNT_CHASE_BONUS.includes(zk);
    const inStrikeZone=STRIKE9_ZONE_KEYS.includes(zk);

    if(inSweetSpot){
      return {
        strongMult:Math.max(0.50,1.0-(0.35*scale)),
        weakMult:Math.max(0.65,1.0-(0.22*scale)),
        swingMissMult:1.0+(0.40*scale),
        isCourage:false,isDanger:false,isTake:false
      };
    }

    if(inChaseBonus){
      return {
        strongMult:Math.max(0.60,1.0-(0.25*scale)),
        weakMult:Math.max(0.75,1.0-(0.15*scale)),
        swingMissMult:1.0+(0.30*scale),
        isCourage:false,isDanger:false,isTake:false
      };
    }

    if(inStrikeZone){
      // Batter protecting — more likely to make contact on strike zone pitches
      return {
        strongMult:1.0+(0.20*scale),
        weakMult:1.0+(0.15*scale),
        swingMissMult:Math.max(0.70,1.0-(0.20*scale)),
        isCourage:false,isDanger:false,isTake:false
      };
    }
  }

  // NEUTRAL COUNTS — 50% of hitter's count effect
  const neutralCounts=['0-0','1-0','1-1','2-1'];
  if(neutralCounts.includes(ct)&&dangerTable){
    const zones=dangerTable[typeKey]&&dangerTable[typeKey]['2-0']?
      dangerTable[typeKey]['2-0']:
      (dangerTable['GENERIC']['2-0']||[]);
    const inDanger=zones.includes(zk);

    if(inDanger){
      return {
        strongMult:1.0+(0.35*scale*0.50),
        weakMult:1.0+(0.18*scale*0.50),
        swingMissMult:Math.max(0.75,1.0-(0.18*scale*0.50)),
        isCourage:false, isDanger:true, isTake:false
      };
    } else {
      // Courage pitch in neutral count — smaller bonus than hitter's count
      const isChasezone=typeof CHASE_ZONE_KEYS!=='undefined'&&CHASE_ZONE_KEYS.includes(zk);
      const isEdgezone=typeof EDGE8_ZONE_KEYS!=='undefined'&&EDGE8_ZONE_KEYS.includes(zk);
      if(isChasezone||isEdgezone){
        return {
          strongMult:Math.max(0.80,1.0-(0.12*scale*0.50)),
          weakMult:Math.max(0.88,1.0-(0.08*scale*0.50)),
          swingMissMult:1.0+(0.15*scale*0.50),
          isCourage:true, isDanger:false, isTake:false
        };
      }
    }
  }

  return noMod;
}

function buildSimWeights(zk,rl,bd,ct,speed,pitchKey){
  const inStrike=STRIKE_ZONE_KEYS.includes(zk);
  const isEdge=typeof EDGE8_ZONE_KEYS!=='undefined'&&
    EDGE8_ZONE_KEYS.includes(zk)||
    typeof EDGE_LINE_KEYS!=='undefined'&&
    EDGE_LINE_KEYS.includes(zk);
  const lvl=getBatterLevelConfig();
  const weakMult=lvl.weakContactPct/0.65;
  const strongMult=lvl.strongContactPct/0.35;
  const w=inStrike?{
    BALL:0,
    STRIKE:30,
    'FOUL (STRAIGHT BACK)':7,
    'FOUL (PULLED)':6,
    'FOUL (LATE)':5,
    'CHECK SWING':14,
    'WEAK CONTACT':Math.round(18*weakMult),
    'STRONG CONTACT':Math.round(12*strongMult),
    'SWING & MISS':8
  }:isEdge?{
    // Edge zones — check swing most likely outcome
    // Batter starts swing then holds up on boundary pitch
    BALL:20,
    STRIKE:8,
    'FOUL (STRAIGHT BACK)':6,
    'FOUL (PULLED)':5,
    'FOUL (LATE)':5,
    'CHECK SWING':28,
    'WEAK CONTACT':Math.round(6*weakMult),
    'STRONG CONTACT':Math.round(3*strongMult),
    'SWING & MISS':15
  }:{
    BALL:55,
    'FOUL (STRAIGHT BACK)':4,
    'FOUL (PULLED)':3,
    'FOUL (LATE)':3,
    'CHECK SWING':10,
    'WEAK CONTACT':Math.round(8*weakMult),
    'STRONG CONTACT':Math.round(4*strongMult),
    'SWING & MISS':23
  };
  const sitMod=getSituationModifier();
  w['STRONG CONTACT']=Math.max(1,w['STRONG CONTACT']*sitMod.contactQualityMult);
  w['WEAK CONTACT']=Math.max(1,w['WEAK CONTACT']*(2-sitMod.contactQualityMult));
  // ── Immaculate inning prevention ──
  // When pitcher has thrown 6+ strike pitches with 2 outs, batter becomes more alert
  if(!ANTIC_OLD_WAKEUP_OFF&&outCount>=2&&inningStrikePitches>=6){ // A6 part 4: old rule off
    const mlConf=window._mlWeights?window._mlWeights.confidence:0;
    const mlBoost=1+mlConf*0.5; // up to 50% stronger at 85% confidence
    if(inningStrikePitches>=8){
      // STRONG prevention — immaculate inning moment
      // Batter is fully locked in — expect fouls and battles
      const strongFoulMult=3.0*mlBoost;
      const strongMissMult=0.4;
      const strongHitMult=2.0*mlBoost;
      w['FOUL (STRAIGHT BACK)']=Math.round((w['FOUL (STRAIGHT BACK)']||0)*strongFoulMult);
      w['FOUL (PULLED)']=Math.round((w['FOUL (PULLED)']||0)*strongFoulMult);
      w['FOUL (LATE)']=Math.round((w['FOUL (LATE)']||0)*strongFoulMult);
      w['SWING & MISS']=Math.max(1,Math.round((w['SWING & MISS']||0)*strongMissMult));
      w['STRONG CONTACT']=Math.round((w['STRONG CONTACT']||0)*strongHitMult);
      w['WEAK CONTACT']=Math.round((w['WEAK CONTACT']||0)*strongHitMult);
      if(w.STRIKE!==undefined) w.STRIKE=Math.max(1,Math.round(w.STRIKE*0.5));
    } else {
      // LIGHT prevention — pitcher on a roll, batter waking up
      const lightFoulMult=2.0*mlBoost;
      const lightHitMult=1.5*mlBoost;
      w['FOUL (STRAIGHT BACK)']=Math.round((w['FOUL (STRAIGHT BACK)']||0)*lightFoulMult);
      w['FOUL (PULLED)']=Math.round((w['FOUL (PULLED)']||0)*lightFoulMult);
      w['FOUL (LATE)']=Math.round((w['FOUL (LATE)']||0)*lightFoulMult);
      w['STRONG CONTACT']=Math.round((w['STRONG CONTACT']||0)*lightHitMult);
      w['WEAK CONTACT']=Math.round((w['WEAK CONTACT']||0)*lightHitMult);
    }
  }

  if(PITCHER_COUNTS.includes(ct)){
    w.BALL=Math.max(0,(w.BALL||0)-8);
    w['SWING & MISS']+=10;
    if(w.STRIKE!==undefined) w.STRIKE+=2;
    w['FOUL (STRAIGHT BACK)']=(w['FOUL (STRAIGHT BACK)']||0)+1;
    w['FOUL (PULLED)']=(w['FOUL (PULLED)']||0)+1;
    w['STRONG CONTACT']-=3;
  }
  if(HITTER_COUNTS.includes(ct)){
    w.BALL=Math.max(0,(w.BALL||0)+10);
    w['STRONG CONTACT']+=10;
    w['WEAK CONTACT']+=3;
    w['SWING & MISS']-=8;
    if(w.STRIKE!==undefined) w.STRIKE-=5;
  }
  // Roles (SETUP / PUTAWAY / CHASE) are teaching labels only: they never change outcomes.
  // Removed Oct 22, 2026 (sim-engine-audit.md, problem 9): PUTAWAY/CHASE odds changes inherited from Phase 1.
  if(bd){if(w.STRIKE!==undefined)w.STRIKE+=10;w.BALL=Math.max(0,(w.BALL||0)-6);}

  if(CHASE_ZONE_KEYS.includes(zk)) delete w.STRIKE;

  if(speed){
    const velMod=getVelocityModifiers(speed,pitchKey);
    if(velMod.swingMissBonus>0){
      w['SWING & MISS']=Math.max(1,w['SWING & MISS']*(1+velMod.swingMissBonus*3));
    }
    if(velMod.contactBonus>0){
      const contactScale=1+velMod.contactBonus*4;
      w['STRONG CONTACT']=Math.max(1,w['STRONG CONTACT']*contactScale);
      if(velMod.contactBonus>0.50){
        w['SWING & MISS']=Math.max(1,w['SWING & MISS']*0.20);
        w['WEAK CONTACT']=Math.max(1,w['WEAK CONTACT']*0.50);
      }else if(velMod.contactBonus>0.25){
        w['SWING & MISS']=Math.max(1,w['SWING & MISS']*0.50);
      }
    }

    if(velMod.contactBonus>0.70){
      const totalWeight=Object.values(w).reduce((s,v)=>s+v,0);
      const currentStrongPct=w['STRONG CONTACT']/totalWeight;
      if(currentStrongPct<0.60){
        const targetWeight=totalWeight*0.60;
        w['STRONG CONTACT']=Math.max(w['STRONG CONTACT'],targetWeight);
      }
    }
  }

  // A6 part 4 (Nov 2026): the speed-difference rule (getSpeedDiffModifier, which added to
  // swing & miss by the speed change from the last pitch) is folded into anticipation's speed
  // reading: this speed vs the speed the batter expects from memory (A6 section 4, decision 1).
  // getSpeedDiffModifier stays in the file but is no longer called.

  if(pitchKey){
    if(pitchKey==='KN'){
      // Knuckleball uses sweet spot model instead of breaking ball recognition
      const knMod=getKnuckleballModifier(speed);
      w['SWING & MISS']=Math.max(1,(w['SWING & MISS']||1)*knMod.swingMissMult);
      w['STRONG CONTACT']=Math.max(1,(w['STRONG CONTACT']||1)*knMod.strongMult);
      w['WEAK CONTACT']=Math.max(1,(w['WEAK CONTACT']||1)*knMod.weakMult);
    }else{
      const bbMod=getBreakingBallModifier(pitchKey);
      w['SWING & MISS']=Math.max(1,w['SWING & MISS']+(bbMod.swingMissBonus*100));
    }
  }

  // Location repetition penalty, tunnel reward, and count-location interaction
  if(simMode){
    // A6 part 4 (Nov 2026): batter anticipation replaces the repetition penalty and the
    // tunnel reward here (A6 sections 4, 5 and 7). getLocationRepetitionPenalty and
    // getTunnelReward stay in the file but are no longer called. Their old parts now live in
    // the anticipation readings:
    //   - repeated zone / height / side   -> location reading
    //   - repeated pitch type             -> type reading
    //   - tunnel overlap tiers            -> type hidden by the tunnel (x0.8 per repeat)
    //   - the 8+ mph bonus, hesitation    -> speed and order readings
    // The batter remembers the whole game, shared by batter type (same 0.6, other 0.3).
    const countLoc=getCountLocationModifier(zk,pitchKey);

    // Store count-location result for sim log — accessible in throwPitch
    window.__lastCountLocMod=countLoc;

    // Apply batter anticipation: E from -ceiling (fooled) to +ceiling (sitting on it).
    // Strong contact x(1+1.0E), swing & miss x(1-0.8E), weak contact x(1-0.3E),
    // the three fouls x(1+0.5E) (their mix is kept; B1 sets the label afterwards).
    // Same place on all three zone paths (edge, inner, chase all use buildSimWeights).
    // The edge and chase swing chance get x(1-0.4E) where they are decided.
    // No anticipation (sim mode off, or no pitch yet): E is 0 and nothing changes.
    applyAnticipation(w);
    // Count-location below is unchanged (A6 section 5).

    // Apply count-location modifier on top
    w['STRONG CONTACT']=Math.max(1,(w['STRONG CONTACT']||1)*countLoc.strongMult);
    w['WEAK CONTACT']=Math.max(1,(w['WEAK CONTACT']||1)*countLoc.weakMult);
    w['SWING & MISS']=Math.max(1,(w['SWING & MISS']||1)*countLoc.swingMissMult);
  }

  if(inStrike) delete w.BALL;
  Object.keys(w).forEach(k=>{w[k]=Math.max(1,w[k]);});
  return w;
}

function getSimOutcome(zk,rl,bd,ct,speed,pitchKey){return pickWeightedRecord(buildSimWeights(zk,rl,bd,ct,speed,pitchKey));}
function getVelocityFloor(pitchKey,level){
  const isFastball=['4FB','2FB','SK','CT'].includes(pitchKey);
  const isPowerBreaking=['SL','SWP','SLV'].includes(pitchKey);
  const isKnuckleball=pitchKey==='KN';

  if(isKnuckleball) return 0; // Knuckleball exempt from floor

  const fastballFloors={
    rec10:25,rec12:30,club10:28,club12:35,
    comp13:40,hsjv:50,hsvar:60,college:72,pro:80
  };
  const powerBreakingFloors={
    rec10:20,rec12:25,club10:25,club12:30,
    comp13:35,hsjv:42,hsvar:52,college:62,pro:68
  };
  const softBreakingFloors={
    rec10:15,rec12:20,club10:20,club12:25,
    comp13:28,hsjv:35,hsvar:42,college:52,pro:58
  };

  if(isFastball) return fastballFloors[level]||40;
  if(isPowerBreaking) return powerBreakingFloors[level]||35;
  return softBreakingFloors[level]||30;
}

function isBelowVelocityFloor(speed,pitchKey){
  if(!speed||!pitchKey) return false;
  const floor=getVelocityFloor(pitchKey,batterLevel);
  return speed<floor;
}

function getBelowFloorContactBonus(speed,pitchKey){
  const floor=getVelocityFloor(pitchKey,batterLevel);
  if(floor===0||speed>=floor) return {strongMult:1.0,weakMult:1.0};
  const deficit=floor-speed;
  const levelScale={
    rec10:0.25,rec12:0.25,club10:0.35,club12:0.40,
    comp13:0.50,hsjv:0.65,hsvar:0.80,college:0.90,pro:1.00
  };
  const scale=levelScale[batterLevel]||0.55;
  // More deficit = bigger bonus, capped at 4x strong contact at pro level
  const strongMult=1.0+Math.min(3.0,deficit*0.08)*scale;
  const weakMult=1.0+Math.min(1.5,deficit*0.04)*scale;
  return {strongMult,weakMult};
}

function simulateOutcome(zk,rl,bd,ct,speed,pitchKey){
  if(simMode&&atBatOver) return 'BALL';
  const effSpeed=typeof speed==='number'?speed:parseInt((document.getElementById('spd')||{}).value,10)||0;
  const effPitchKey=pitchKey||pitch;

  // Set count-location modifier at the start of every outcome calculation
  if(simMode){
    window.__lastCountLocMod=getCountLocationModifier(zk,effPitchKey);
  }
  if(CHASE_ZONE_KEYS.includes(zk)){
    const pSwing=anticSwing(getChaseZoneSwingProbability(strikeCount),0.97); // A6 part 4
    if(Math.random()<pSwing){
      const w=buildSimWeights(zk,rl,bd,ct,effSpeed,effPitchKey);
      delete w.BALL;
      Object.keys(w).forEach(k=>{w[k]=Math.max(1,w[k]);});
      const result=pickWeightedRecord(w);
      if(effSpeed) lastPitchSpeed=effSpeed;
      return result;
    }
    const ump=getUmpireSetting();
    if(effSpeed) lastPitchSpeed=effSpeed;
    return 'BALL';
  }
  // Below velocity floor — batter always swings at in-zone pitches
  if(isBelowVelocityFloor(effSpeed,effPitchKey) && STRIKE_ZONE_KEYS.includes(zk)){
    const w=buildSimWeights(zk,rl,bd,ct,effSpeed,effPitchKey);
    // Force swing — remove called strike possibility
    delete w.STRIKE;
    delete w.BALL;
    // Apply below-floor contact bonus
    const bonus=getBelowFloorContactBonus(effSpeed,effPitchKey);
    w['STRONG CONTACT']=Math.max(1,(w['STRONG CONTACT']||1)*bonus.strongMult);
    w['WEAK CONTACT']=Math.max(1,(w['WEAK CONTACT']||1)*bonus.weakMult);
    // Reduce swing and miss — batter can time this pitch
    w['SWING & MISS']=Math.max(1,(w['SWING & MISS']||1)*0.25);
    Object.keys(w).forEach(k=>{w[k]=Math.max(1,w[k]);});
    if(effSpeed) lastPitchSpeed=effSpeed;
    return pickWeightedRecord(w);
  }

  const result=getSimOutcome(zk,rl,bd,ct,effSpeed,effPitchKey);
  if(result==='STRIKE'){
    const ump=getUmpireSetting();
    // Gradient — inner zones less likely to be called ball than edge zones
    const gradientBallProb=ump.inZoneBallProb*getZoneBorderDistance(zk);
    if(Math.random()<gradientBallProb){
      if(effSpeed) lastPitchSpeed=effSpeed;
      return 'CALLED BALL';
    }
    // Homer umpire extra bias on in-zone pitches near border
    if(ump.homerBias&&getZoneBorderDistance(zk)>0.5&&Math.random()<0.08){
      if(effSpeed) lastPitchSpeed=effSpeed;
      return 'CALLED BALL';
    }
    if(effSpeed) lastPitchSpeed=effSpeed;
    return 'CALLED STRIKE';
  }
  if(effSpeed) lastPitchSpeed=effSpeed;
  return result;
}

function getAnimationDelay(){
  if(typeof PITCHES==='undefined'||typeof pitch==='undefined') return 1200;
  const ms=PITCHES[pitch]&&PITCHES[pitch].ms?PITCHES[pitch].ms:1000;
  return ms+300; // ball flight + small buffer
}

function applySimCountOutcome(outcome,strikesAtStart){
  let display=outcome;
  if(outcome==='BALL'||outcome==='CALLED BALL') ballCount=Math.min(4,ballCount+1);
  else if(outcome==='CHECK SWING'){
    // Zone-based ruling
    // Chase zones → always ball
    // Edge zones → umpire probability
    // Strike zones → always strike
    const umpSetting=getUmpireSetting();
    let checkSwingStrike=false;
    if(CHASE_ZONE_KEYS.includes(zone)){
      checkSwingStrike=false;
    } else if(EDGE8_ZONE_KEYS.includes(zone)||
      EDGE_LINE_KEYS.includes(zone)){
      const prob=EDGE_LINE_KEYS.includes(zone)
        ?umpSetting.cornerStrikeProb
        :umpSetting.edgeStrikeProb;
      checkSwingStrike=Math.random()<prob;
    } else {
      // Strike zone — always strike
      checkSwingStrike=true;
    }
    if(checkSwingStrike){
      strikeCount=Math.min(3,strikeCount+1);
      display='CHECK SWING (STRIKE)';
    } else {
      ballCount=Math.min(4,ballCount+1);
      display='CHECK SWING (BALL)';
    }
    window.__lastCheckSwing={zone,pitch,
      wasStrike:checkSwingStrike};
  }
  else if(outcome==='STRIKE'||outcome==='SWING & MISS'||outcome==='CALLED STRIKE') strikeCount=Math.min(3,strikeCount+1);
  else if((outcome==='FOUL'||
    outcome==='FOUL (PULLED)'||
    outcome==='FOUL (LATE)'||
    outcome==='FOUL (STRAIGHT BACK)')&&
    strikesAtStart<2)
    strikeCount=Math.min(2,strikeCount+1);
  renderCount();
  if(ballCount>=4){
    display='WALK';
    totalWalks++;
    updateDiamondStats();
    if(simMode){
      const delay=getAnimationDelay();
      setTimeout(()=>{
        applyWalkToRunners();
        lockThrowButton();
        showSimAdvanceButton();
      },delay);
    } else {
      showSimAdvanceButton();
    }
    saveSimState();
    return display;
  }
  if(strikeCount>=3&&(outcome==='STRIKE'||outcome==='SWING & MISS'||outcome==='CALLED STRIKE'||display==='CHECK SWING (STRIKE)')){
    display='STRIKEOUT';
    totalStrikeouts++;
    updateDiamondStats();
    addSimOutCore();
    if(simMode){
      lockThrowButton();
      // Descriptive strikeout badge based on how it happened
      const edgeZones=['TL-CRN','TR-CRN','BL-CRN','BR-CRN','TOP-EDG','BOT-EDG','LFT-EDG','RGT-EDG'];
      const chaseZones=['CUL','CUM','CUR','CLO-L','CLO-M','CLO-R','CIN','COUT'];
      const isEdge=edgeZones.includes(zone);
      const isChase=chaseZones.includes(zone);
      if(outcome==='SWING & MISS'){
        lastSimDiamondBadgeText='STRIKEOUT — SWING & MISS';
      } else if(outcome==='CALLED STRIKE'&&isChase){
        lastSimDiamondBadgeText='STRIKEOUT — BATTER FROZEN ON BORDERLINE PITCH';
      } else if(outcome==='CALLED STRIKE'&&isEdge){
        lastSimDiamondBadgeText='STRIKEOUT — CALLED STRIKE ON THE CORNER';
      } else if(outcome==='CALLED STRIKE'){
        lastSimDiamondBadgeText='STRIKEOUT — BATTER CAUGHT LOOKING';
      } else if(display==='CHECK SWING (STRIKE)'){
        lastSimDiamondBadgeText='STRIKEOUT — CHECK SWING';
      } else {
        lastSimDiamondBadgeText='STRIKEOUT';
      }
    }
    showSimAdvanceButton();saveSimState();return display;
  }
  if(outcome==='GROUND OUT'||outcome==='POP FLY'){ballCount=0;strikeCount=0;renderCount();addSimOutCore();if(simMode){lockThrowButton();lastSimDiamondBadgeText=outcome;}showSimAdvanceButton();saveSimState();return outcome;}
  if(outcome==='SINGLE'||outcome==='DOUBLE'||outcome==='TRIPLE'||outcome==='HOME RUN'){
    totalHits++;
    updateDiamondStats();
    ballCount=0;strikeCount=0;renderCount();
    if(simMode){
      const delay=getAnimationDelay();
      setTimeout(()=>{
        applyHitToRunners(outcome);
        lockThrowButton();
        showSimAdvanceButton();
      },delay);
      scheduleSimSequenceClear(delay+2000);
    } else {
      showSimAdvanceButton();
      scheduleSimSequenceClear(2000);
    }
    saveSimState();
    return outcome;
  }
  saveSimState();
  return display;
}

function openDiamondModal(){
  updateDiamondUI();
  const outCountForModal=outCount||0;
  ['modal-out-1','modal-out-2','modal-out-3'].forEach((id,i)=>{
    const dot=document.getElementById(id);
    if(dot) dot.style.background=i<outCountForModal?'#f87171':'transparent';
  });
  const sp=document.getElementById('modal-stat-pitches');
  const sk=document.getElementById('modal-stat-k');
  const sb=document.getElementById('modal-stat-bb');
  const sh=document.getElementById('modal-stat-h');
  if(sp) sp.textContent=totalPitchCount||0;
  if(sk) sk.textContent=totalStrikeouts||0;
  if(sb) sb.textContent=totalWalks||0;
  if(sh) sh.textContent=totalHits||0;
  const newInningBtn=document.getElementById('modal-new-inning-btn');
  if(newInningBtn) newInningBtn.style.display=outCountForModal>=3?'block':'none';
  const badge=document.getElementById('diamond-outcome-badge');
  if(badge&&pendingRunnerUpdate){
    const colors={
      'SINGLE':  {bg:'#1a0c04',border:'#f97316',text:'#f97316'},
      'DOUBLE':  {bg:'#0f172a',border:'#60a5fa',text:'#60a5fa'},
      'TRIPLE':  {bg:'#0a1a10',border:'#4ade80',text:'#4ade80'},
      'HOME RUN':{bg:'#1e1033',border:'#c084fc',text:'#c084fc'},
      'WALK':    {bg:'#0a1a10',border:'#4ade80',text:'#4ade80'},
    };
    const c=colors[pendingRunnerUpdate.hitType]||{bg:'#0d1520',border:'#7ec8e3',text:'#7ec8e3'};
    badge.textContent=pendingRunnerUpdate.hitType;
    badge.style.display='block';
    badge.style.background=c.bg;
    badge.style.border='0.5px solid '+c.border;
    badge.style.color=c.text;
  } else if(badge&&lastSimDiamondBadgeText){
    const tc={
      'STRIKEOUT':{bg:'#1a0a0a',border:'#f87171',text:'#f87171'},
      'GROUND OUT':{bg:'#1a1810',border:'#a8a29e',text:'#d6d3d1'},
      'POP FLY':{bg:'#1a1810',border:'#a8a29e',text:'#d6d3d1'},
    };
    const c=tc[lastSimDiamondBadgeText]||{bg:'#0d1520',border:'#7ec8e3',text:'#7ec8e3'};
    badge.textContent=lastSimDiamondBadgeText;
    badge.style.display='block';
    badge.style.background=c.bg;
    badge.style.border='0.5px solid '+c.border;
    badge.style.color=c.text;
    lastSimDiamondBadgeText=null;
  } else if(badge){
    badge.style.display='none';
  }
  const modal=document.getElementById('diamondmodal');
  if(modal) modal.style.display='flex';
}

function closeDiamondModal(){
  const modal=document.getElementById('diamondmodal');
  if(modal) modal.style.display='none';
  updateSimStatBar();
  saveSimState();
}

function updateDiamondUI(){
  ['first','second','third'].forEach(base=>{
    const btn=document.getElementById('base-'+base);
    if(btn) btn.classList.toggle('occupied',runners[base]);
  });
  const ms=document.getElementById('modal-score');
  if(ms) ms.textContent='SCORE: '+totalScore;
  const rr=document.getElementById('runs-result');
  if(rr&&pendingRunnerUpdate){
    let msg='';
    if(pendingRunnerUpdate.hitType==='WALK'){
      msg=pendingRunnerUpdate.runsScored>0?
        'Bases loaded walk - run scores':'Batter advances to 1st - forced runners advance';
    } else if(pendingRunnerUpdate.hitType==='HOME RUN'){
      const total=(pendingRunnerUpdate.runsScored);
      msg=total+' run'+(total>1?'s':'')+' score - bases clear';
    } else if(pendingRunnerUpdate.hitType==='TRIPLE'){
      msg=pendingRunnerUpdate.runsScored>0?
        pendingRunnerUpdate.runsScored+' run'+(pendingRunnerUpdate.runsScored>1?'s':'')+' score - batter on 3rd':
        'Batter on 3rd - bases clear';
    } else if(pendingRunnerUpdate.hitType==='DOUBLE'){
      msg=pendingRunnerUpdate.runsScored>0?
        pendingRunnerUpdate.runsScored+' run'+(pendingRunnerUpdate.runsScored>1?'s':'')+' score - batter on 2nd':
        'Batter on 2nd - adjust runners as needed';
    } else if(pendingRunnerUpdate.hitType==='SINGLE'){
      msg=pendingRunnerUpdate.runsScored>0?
        '1 run scores - batter on 1st':
        'Batter on 1st - adjust runners as needed';
    }
    rr.textContent=msg;
    rr.style.color=pendingRunnerUpdate.runsScored>0?'#4ade80':'#7ec8e3';
  }else if(rr){
    rr.textContent='Tap bases to adjust runner positions';
    rr.style.color='#5a8aaa';
  }
}

function toggleBase(base){
  runners[base]=!runners[base];
  updateDiamondUI();
}

function addRun(){
  totalScore++;
  updateDiamondUI();
  updateSimStatBar();
}

function removeRun(){
  totalScore=Math.max(0,totalScore-1);
  updateDiamondUI();
  updateSimStatBar();
}

function installSimThrowGuard(){
  if(typeof throwPitch==='function'&&!throwPitch.__simGuarded){
    const originalThrowPitch=throwPitch;
    const guardedThrowPitch=function(){
      if(simMode&&atBatOver) return;
      return originalThrowPitch.apply(this,arguments);
    };
    guardedThrowPitch.__simGuarded=true;
    throwPitch=guardedThrowPitch;
  }
}

if(typeof window!=='undefined'){
  if(document.readyState==='complete') installSimThrowGuard();
  else window.addEventListener('load',installSimThrowGuard);
}

function updateDiamondStats(){
  const kEl=document.getElementById('modal-stat-k');
  const bbEl=document.getElementById('modal-stat-bb');
  const hEl=document.getElementById('modal-stat-h');
  const kEl2=document.getElementById('pc-strikeouts');
  const bbEl2=document.getElementById('pc-walks');
  const hEl2=document.getElementById('pc-hits');
  if(kEl) kEl.textContent=totalStrikeouts;
  if(bbEl) bbEl.textContent=totalWalks;
  if(hEl) hEl.textContent=totalHits;
  if(kEl2) kEl2.textContent=totalStrikeouts;
  if(bbEl2) bbEl2.textContent=totalWalks;
  if(hEl2) hEl2.textContent=totalHits;
}
function handleSimOutcome(pitchName,outcome,speed,pitchKey){
  incrementPitchCount();
  // Track cumulative game stats
  if(outcome==='STRIKEOUT') totalStrikeouts++;
  else if(outcome==='WALK') totalWalks++;
  else if(['SINGLE','DOUBLE','TRIPLE','HOME RUN'].includes(outcome)) totalHits++;
  const effSpeed=typeof speed==='number'?speed:parseInt((document.getElementById('spd')||{}).value,10)||0;
  if(effSpeed) lastPitchSpeed=effSpeed;
  // Track strike pitches this inning for immaculate inning prevention
  const strikeOutcomes=['STRIKE','CALLED STRIKE','SWING & MISS','FOUL',
    'FOUL (STRAIGHT BACK)','FOUL (PULLED)','FOUL (LATE)',
    'CHECK SWING (STRIKE)','STRIKEOUT'];
  if(strikeOutcomes.includes(outcome)){
    inningStrikePitches++;
  }
  const prominent=outcome==='WALK'||outcome==='STRIKEOUT';
  const showLbl=(batterType!=='RANDOM')||batterRevealed;
  const takePrefix=(outcome==='CALLED STRIKE'||outcome==='CALLED BALL')?'TAKE: ':'';
  let logOutcome=outcome;
  let foulType=null;
  if(outcome==='FOUL (PULLED)'){
    foulType='PULLED';
    window.__lastFoulType=foulType;
  } else if(outcome==='FOUL (LATE)'){
    foulType='LATE';
    window.__lastFoulType=foulType;
  } else if(outcome==='FOUL (STRAIGHT BACK)'){
    foulType='STRAIGHT_BACK';
    window.__lastFoulType=foulType;
  } else if(outcome==='CHECK SWING'){
    window.__lastCheckSwing={zone,pitch};
    logOutcome='CHECK SWING — batter showed interest';
  }
  addSimLogEntry(
    (showLbl?'['+getBatterSimLogLabel()+'] ':'')+
    pitchName+' → '+takePrefix+logOutcome,
    outcome,
    prominent
  );
  if(typeof onSimPitchRecorded==='function') onSimPitchRecorded(zone,pitch,outcome);

  // Add courage pitch or danger zone log entry
  const clm=window.__lastCountLocMod;
  if(clm){
    if(clm.isCourage&&['SWING & MISS','STRIKEOUT','CALLED STRIKE'].includes(outcome)){
      addSimLogEntry('COURAGE PITCH — unexpected location paid off',outcome,false);
    }
    if(clm.isDanger&&['SINGLE','DOUBLE','TRIPLE','HOME RUN','GROUND OUT','POP FLY'].includes(outcome)){
      addSimLogEntry('DANGER ZONE — batter was sitting on that location',outcome,false);
    }
    window.__lastCountLocMod=null;
  }
}

const __baseSaveSimState=(typeof saveSimState==='function')?saveSimState:null;
saveSimState=function(){
  if(__baseSaveSimState) __baseSaveSimState();
  try{
    if(!simMode) return;
    const raw=sessionStorage.getItem(SIM_SESSION_KEY);
    if(!raw) return;
    const d=JSON.parse(raw);
    const bl=document.getElementById('batterlevel');
    d.batterLevel=(bl&&bl.value?bl.value:batterLevel||'rec12');
    d.gameSituation=gameSituation||'NEUTRAL';
    d.umpireQuality=umpireQuality||'GOOD';
    d.lastPitchSpeed=lastPitchSpeed||0;
    d.runners={first:!!runners.first,second:!!runners.second,third:!!runners.third};
    d.totalScore=totalScore||0;
    d.inningHits=inningHits||0;
    d.scoreboardData=Array.isArray(scoreboardData)?scoreboardData:[];
    d.pendingRunnerUpdate=pendingRunnerUpdate||null;
    d.totalPitchCount=totalPitchCount||0;
    d.totalStrikeouts=totalStrikeouts||0;
    d.totalWalks=totalWalks||0;
    d.totalHits=totalHits||0;
    d.pulledPitchers=Array.isArray(pulledPitchers)?pulledPitchers:[];
    sessionStorage.setItem(SIM_SESSION_KEY,JSON.stringify(d));
  }catch(e){}
};

const __baseRestoreSimState=(typeof restoreSimState==='function')?restoreSimState:null;
restoreSimState=function(){
  if(__baseRestoreSimState) __baseRestoreSimState();
  try{
    const raw=sessionStorage.getItem(SIM_SESSION_KEY);
    if(raw){
    const d=JSON.parse(raw);
    batterLevel=(typeof d.batterLevel==='string'&&BATTER_LEVELS[d.batterLevel])?d.batterLevel:'rec12';
    gameSituation=(typeof d.gameSituation==='string'&&SITUATION_MODIFIERS[d.gameSituation])?d.gameSituation:'NEUTRAL';
    umpireQuality=(typeof d.umpireQuality==='string'&&UMPIRE_SETTINGS[d.umpireQuality])?d.umpireQuality:'GOOD';
    lastPitchSpeed=Math.max(0,parseInt(d.lastPitchSpeed,10)||0);
    runners={
      first:!!(d.runners&&d.runners.first),
      second:!!(d.runners&&d.runners.second),
      third:!!(d.runners&&d.runners.third)
    };
    totalScore=Math.max(0,parseInt(d.totalScore,10)||0);
    inningHits=Math.max(0,parseInt(d.inningHits,10)||0);
    scoreboardData=Array.isArray(d.scoreboardData)?d.scoreboardData:[];
    pendingRunnerUpdate=d.pendingRunnerUpdate&&typeof d.pendingRunnerUpdate==='object'?d.pendingRunnerUpdate:null;
    const bl=document.getElementById('batterlevel');
    if(bl) bl.value=batterLevel;
    ['NEUTRAL','AHEAD','BEHIND'].forEach(key=>{
      const btn=document.getElementById('sit'+key);
      if(btn) btn.classList.toggle('active',key===gameSituation);
    });
    ['GOOD','BAD','HOMER'].forEach(key=>{
      const btn=document.getElementById('ump'+key);
      if(btn) btn.classList.toggle('active',key===umpireQuality);
    });
    updateDiamondUI();
    updateSimStatBar();
    totalPitchCount=Math.max(0,parseInt(d.totalPitchCount,10)||0);
    totalStrikeouts=Math.max(0,parseInt(d.totalStrikeouts,10)||0);
    totalWalks=Math.max(0,parseInt(d.totalWalks,10)||0);
    totalHits=Math.max(0,parseInt(d.totalHits,10)||0);
    pulledPitchers=Array.isArray(d.pulledPitchers)?d.pulledPitchers:[];
    // Restore sim mode UI state
    if(simMode){
      const sb=document.getElementById('simbtn');
      if(sb){sb.textContent='SIM MODE ON';sb.classList.add('on');}
      updateSimPanelVisibility();
      updateFatigueUI();
      applyFatigueToVelocity();
      renderCount();
      updateSimStatBar();
      updateSimLogUI();
    }
    }
  }catch(e){
    batterLevel='rec12';
    gameSituation='NEUTRAL';
    umpireQuality='GOOD';
    lastPitchSpeed=0;
    runners={first:false,second:false,third:false};
    totalScore=0;
    inningHits=0;
    scoreboardData=[];
    pendingRunnerUpdate=null;
  }
  if(typeof updateFatigueUI==='function') updateFatigueUI();
  if(typeof applyFatigueToVelocity==='function') applyFatigueToVelocity();
};

function modalNewBatter(){
  closeDiamondModal();
  if(atBatOver) handleNewBatter();
}

function generateTeamRuns(){
  // Read pitcher state
  const profile=getProfile();
  const ageGroup=profile&&profile.ageGroup?profile.ageGroup:'hsvar';
  // Age-aware max runs per inning
  const maxRuns={
    comp13:4,hsjv:3,hsvar:3,college:2,pro:2
  }[ageGroup]||3;
  // Pitcher state this inning
  const pitcherStruggling=inningRunsAllowed>0;
  const scoreDiff=teamScore-totalScore;
  const pitcherWinning=scoreDiff>0;
  const losingBadly=scoreDiff<=-3;
  const fatigue=typeof getFatigueLevelCurrent==='function'?getFatigueLevelCurrent():'fresh';
  const tired=fatigue==='tired'||fatigue==='exhausted';
  // Four psychological scenarios
  let runsGenerated=0;
  const r=Math.random();
  if(pitcherStruggling){
    if(losingBadly){
      // Losing badly — increase adversity to simulate difficult outing
      // 40% encouragement, 60% adversity
      if(r<0.40){
        runsGenerated=Math.floor(Math.random()*maxRuns)+1;
      }
    } else {
      // Scenario 1 (60%): Encouragement — give runs
      // Scenario 2 (40%): Adversity — no runs
      if(r<0.60){
        runsGenerated=Math.floor(Math.random()*maxRuns)+1;
      }
    }
  } else {
    if(pitcherWinning){
      // Scenario 3 (50/50): Pressure vs Reward
      if(r<0.50){
        runsGenerated=0;
      } else {
        runsGenerated=Math.floor(Math.random()*(maxRuns-1))+1;
      }
    } else {
      // Scenario 4 (55%): Pressure — keep game close
      // (45%): Reward — give runs
      if(r<0.55){
        runsGenerated=0;
      } else {
        runsGenerated=Math.floor(Math.random()*(maxRuns-1))+1;
      }
    }
  }
  // Fatigue modifier — tired pitcher gets more support
  if(tired&&runsGenerated===0&&Math.random()<0.40){
    runsGenerated=1;
  }
  // Late inning intensity — inning 6+ increases pressure
  if(inningNumber>=6&&runsGenerated>0&&Math.random()<0.30){
    runsGenerated=Math.max(0,runsGenerated-1);
  }
  teamScore+=runsGenerated;
  inningRunsAllowed=0;
  return runsGenerated;
}
function modalNewInning(){
  const runsScored=generateTeamRuns();
  // Show team runs notification
  const label=isHomeTeam?'YOUR TEAM':'YOUR TEAM';
  const msg=runsScored===0?
    'Your team did not score this inning.':
    runsScored===1?
    'Your team scored 1 run this inning!':
    'Your team scored '+runsScored+' runs this inning!';
  // Store for display
  window.__pendingTeamRunsMsg=msg;
  window.__pendingTeamRuns=runsScored;
  closeDiamondModal();
  // Show notification then proceed
  showTeamRunsNotification(msg,function(){
    if(atBatOver) handleNewBatter();
  });
}
function showAwayGameOpener(onDone){
  const overlay=document.createElement('div');
  overlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
    +'z-index:10000;display:flex;align-items:center;justify-content:center;'
    +'background:rgba(0,0,0,0.7);';
  const box=document.createElement('div');
  box.style.cssText='background:#0a1520;border:2px solid #7ec8e3;border-radius:12px;'
    +'padding:24px 32px;text-align:center;font-family:\'Bebas Neue\',sans-serif;'
    +'max-width:320px;width:90%;';
  const title=document.createElement('div');
  title.style.cssText='font-size:11px;color:#7ec8e3;letter-spacing:2px;margin-bottom:8px;'
    +'font-family:\'DM Mono\',monospace;';
  title.textContent='AWAY GAME — YOUR TEAM BATS FIRST';
  const scoreDiv=document.createElement('div');
  scoreDiv.style.cssText='font-size:36px;color:#e8f4fd;letter-spacing:3px;margin-bottom:8px;';
  scoreDiv.textContent='AWAY 0 — 0 HOME';
  const msgDiv=document.createElement('div');
  msgDiv.style.cssText='font-size:13px;color:#7ec8e3;letter-spacing:1px;margin-bottom:16px;'
    +'font-family:\'DM Mono\',monospace;line-height:1.5;';
  msgDiv.textContent='Your team bats in the top of inning 1.\nThen you take the mound.';
  const btn=document.createElement('button');
  btn.style.cssText='padding:10px 24px;border-radius:6px;border:none;'
    +'background:#1a3a5c;color:#7ec8e3;font-family:\'Bebas Neue\',sans-serif;'
    +'font-size:16px;letter-spacing:2px;cursor:pointer;width:100%;'
    +'border:1px solid #7ec8e3;';
  btn.textContent='TAKE THE MOUND';
  btn.onclick=function(){
    document.body.removeChild(overlay);
    if(onDone) onDone();
  };
  box.appendChild(title);
  box.appendChild(scoreDiv);
  box.appendChild(msgDiv);
  box.appendChild(btn);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}
function showTeamRunsNotification(msg,onDone){
  const overlay=document.createElement('div');
  overlay.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;'
    +'z-index:10000;display:flex;align-items:center;justify-content:center;'
    +'background:rgba(0,0,0,0.7);';
  const box=document.createElement('div');
  box.style.cssText='background:#0a1520;border:2px solid #4a9a4a;border-radius:12px;'
    +'padding:24px 32px;text-align:center;font-family:\'Bebas Neue\',sans-serif;'
    +'max-width:320px;width:90%;';
  const title=document.createElement('div');
  title.style.cssText='font-size:11px;color:#4a9a4a;letter-spacing:2px;margin-bottom:8px;'
    +'font-family:\'DM Mono\',monospace;';
  title.textContent='YOUR TEAM BATS';
  const scoreDiv=document.createElement('div');
  scoreDiv.style.cssText='font-size:36px;color:#e8f4fd;letter-spacing:3px;margin-bottom:8px;';
  scoreDiv.textContent=isHomeTeam?
    'HOME '+teamScore+' — '+totalScore+' AWAY':
    'AWAY '+teamScore+' — '+totalScore+' HOME';
  const msgDiv=document.createElement('div');
  msgDiv.style.cssText='font-size:13px;color:#86efac;letter-spacing:1px;margin-bottom:16px;'
    +'font-family:\'DM Mono\',monospace;';
  msgDiv.textContent=msg;
  const btn=document.createElement('button');
  btn.style.cssText='padding:10px 24px;border-radius:6px;border:none;'
    +'background:#4a9a4a;color:#fff;font-family:\'Bebas Neue\',sans-serif;'
    +'font-size:16px;letter-spacing:2px;cursor:pointer;width:100%;';
  btn.textContent='TAKE THE MOUND';
  btn.onclick=function(){
    document.body.removeChild(overlay);
    if(onDone) onDone();
  };
  box.appendChild(title);
  box.appendChild(scoreDiv);
  box.appendChild(msgDiv);
  box.appendChild(btn);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}

// ── Tunnel groups in saved games and reports (C6, Oct 2026; see c6-tunnel-groups.md) ──
// Number of tunnels and of pitches in tunnels, from the flags saved with each pitch.
function tunnelCountsC6(pitches){
  const has=function(p,f){return !!(p.tunnelData&&p.tunnelData[f]);};
  return {
    tunnelCount:pitches.filter(function(p){return has(p,'tunnelStart');}).length,
    pitchesInTunnels:pitches.filter(function(p){return has(p,'inTunnel');}).length
  };
}
// Tunnels in a saved game; older games (before C6) keep their old count.
function gameTunnelCount(g){
  return g.tunnelCount!=null?g.tunnelCount:(g.totalTunnels||0);
}
// C6 fields kept when an at-bat is copied into the game record.
function tunnelMetaC6(td){
  return {tunnelNo:td.tunnelNo||0,tunnelStart:!!td.tunnelStart,tunnelQ:td.tunnelQ||0,inTunnel:!!td.inTunnel};
}
// Game report: "PITCHES IN TUNNELS" box (games saved after C6 only).
function addPitchesInTunnelsBox(game,tnStats,tnGameStat){
  if(game.pitchesInTunnels==null) return;
  tnStats.appendChild(tnGameStat('PITCHES IN TUNNELS',game.pitchesInTunnels,'#0c4a6e'));
}
// A6 batter anticipation, logged to the console only (part 1 Nov 2; part 2 Nov 3, 2026).
// Part 2: computed BEFORE the outcome (C4), with the pitch's tunnel hiding its type.
// Changes no outcome and uses no random numbers. Design: a6-anticipation-design.md.
// Turn printing off with window.ANTICIPATION_LOG=false (the harness does this).
const ANTIC_W={loc:0.30,type:0.25,speed:0.30,order:0.15};
const ANTIC_SHARE={same:0.6,other:0.3};
const ANTIC_RECENCY=0.85;
const ANTIC_CONF=2;
const ANTIC_ON_TIME_MPH=3;
const ANTIC_SPEED_RANGE=15;
const ANTIC_TUNNEL_REPEAT=0.8;
const ANTIC_CEILING={
  rec10:0.30,rec12:0.30,club10:0.40,club12:0.48,comp13:0.58,
  hsjv:0.70,hsvar:0.82,college:0.92,pro:1.00
};
const ANTIC_LINE_ZONES=['TL','TM','TR','ML','MM','MR','BL','BM','BR',
  'TL-CRN','TR-CRN','BL-CRN','BR-CRN','TOP-EDG','BOT-EDG','LFT-EDG','RGT-EDG'];
function anticPos(zk){const p=ZPOS[zk];return p?{x:p.x,y:p.y}:null;}
function anticBlend(raw,w){return 0.5+(raw-0.5)*(w/(w+ANTIC_CONF));}
function anticHeight(y){
  if(y>Y_MID+SQ/2) return 'up';
  if(y<Y_MID-SQ/2) return 'down';
  return 'middle';
}
// The first batter of a sim session is labeled RANDOM but plays as GENERIC (Nov 3, decision A).
function anticType(t){return (!t||t==='RANDOM')?'GENERIC':t;}
// Release point of a pitch: stored rp (part 2), else the first point of its path.
function anticRelease(p){
  if(p&&p.rp) return p.rp;
  if(p&&p.pts3d&&p.pts3d.length) return {x:p.pts3d[0].x,y:p.pts3d[0].y,z:p.pts3d[0].z};
  return null;
}
// Memory = earlier pitches this game (gameSeq) + earlier pitches this at-bat (abPrev).
function anticMemory(cur,abPrev){
  const myType=anticType(cur.batterType);
  const past=(typeof gameSeq!=='undefined'&&gameSeq?gameSeq:[]).map(p=>({p:p,ab:false}));
  const ab=abPrev.map(p=>({p:p,ab:true}));
  const all=past.concat(ab);
  const n=all.length;
  return all.map((m,i)=>{
    const share=m.ab?1.0:(anticType(m.p.batterType)===myType?ANTIC_SHARE.same:ANTIC_SHARE.other);
    return {p:m.p,ab:m.ab,w:share*Math.pow(ANTIC_RECENCY,n-1-i)};
  });
}
// A8: is this pitch a new spot on a line (flank-anchor-flank) with a spot already thrown
// this at-bat? Then it is building toward its anchor (neutral). Repeats are counted.
function anticLineBuilding(cur,abPrev){
  if(!ANTIC_LINE_ZONES.includes(cur.zk)) return false;
  const c=anticPos(cur.zk);
  const earlier=[];
  abPrev.forEach(p=>{
    if(ANTIC_LINE_ZONES.includes(p.zk)&&!earlier.includes(p.zk)) earlier.push(p.zk);
  });
  if(earlier.includes(cur.zk)) return false;
  const near=(a,b)=>Math.abs(a.x-b.x)<0.01&&Math.abs(a.y-b.y)<0.01;
  const zoneAt=pt=>ANTIC_LINE_ZONES.find(z=>near(anticPos(z),pt))||null;
  for(const zk of earlier){
    const p=anticPos(zk);
    const mid=zoneAt({x:(p.x+c.x)/2,y:(p.y+c.y)/2}); // this pitch and zk are the flanks
    const pastC=zoneAt({x:2*c.x-p.x,y:2*c.y-p.y});  // this pitch is the anchor
    const pastP=zoneAt({x:2*p.x-c.x,y:2*p.y-c.y});  // zk is the anchor
    if((mid&&mid!==zk&&mid!==cur.zk)||pastC||pastP) return true;
  }
  return false;
}
// C4: how much the current pitch's tunnel hides its type (A6 section 7).
// hide = overlap x 0.8 per earlier tunnel this game with the same type pair, same entrance.
function anticTunnelHide(cur,mem){
  const td=cur.tunnelData;
  if(!td||!td.detected||!td.prevPk) return {hide:0,repeats:0};
  const pair=[cur.pk,td.prevPk].sort().join('|');
  const me=cur.rp;
  const spot=typeof TUNNEL_SAME_SPOT!=='undefined'?TUNNEL_SAME_SPOT:0.051;
  let repeats=0;
  mem.forEach(m=>{
    const t=m.p.tunnelData;
    if(!t||!t.detected||!t.prevPk) return;
    if([m.p.pk,t.prevPk].sort().join('|')!==pair) return;
    const r=anticRelease(m.p);
    if(!me||!r) return;
    if(Math.hypot(me.x-r.x,me.y-r.y,me.z-r.z)<=spot) repeats++;
  });
  return {hide:(td.length||0)*Math.pow(ANTIC_TUNNEL_REPEAT,repeats),repeats:repeats};
}
// cur = the pitch about to be thrown (not yet in seq); abPrev = earlier pitches this at-bat.
function computeAnticipation(cur,abPrev){
  if(!cur) return null;
  const mem=anticMemory(cur,abPrev);
  const W=mem.reduce((s,m)=>s+m.w,0);
  const cp=anticPos(cur.zk);
  let locRaw=0.5,typeRaw=0.5,speedRaw=0.5,orderRaw=0.5,orderW=0;
  let expSpd=null,gap=null,expPk=null,expHt=null,expNext=null,pkSeen={}; // part 5a: report only
  const zSeen={}; // part 5d: report only (where he looked)
  if(W>0){
    let loc=0,typ=0;
    const pkW={},htW={};
    mem.forEach(m=>{
      const mp=anticPos(m.p.zk);
      if(cp&&mp){
        const d=Math.hypot(cp.x-mp.x,cp.y-mp.y);
        loc+=m.w*(0.4*(d<0.03?1:0)+0.3*(Math.abs(cp.y-mp.y)<0.10?1:0)
          +0.3*(Math.abs(cp.x-mp.x)<0.08?1:0));
        const h=anticHeight(mp.y);htW[h]=(htW[h]||0)+m.w;
      }
      if(m.p.pk===cur.pk) typ+=m.w;
      pkW[m.p.pk]=(pkW[m.p.pk]||0)+m.w;
      zSeen[m.p.zk]=(zSeen[m.p.zk]||0)+m.w; // part 5d: report only
    });
    locRaw=loc/W;typeRaw=typ/W;
    const top=o=>Object.keys(o).reduce((a,b)=>o[a]>=o[b]?a:b,Object.keys(o)[0]);
    expPk=top(pkW);expHt=Object.keys(htW).length?top(htW):null;pkSeen=pkW;
    const sp=mem.filter(m=>m.p.spd);
    const sw=sp.reduce((s,m)=>s+m.w,0);
    if(sw>0&&cur.spd){
      expSpd=sp.reduce((s,m)=>s+m.w*m.p.spd,0)/sw;
      gap=expSpd-cur.spd;
      const dir=typeof SPEED_DIFF_DIRECTION!=='undefined'?SPEED_DIFF_DIRECTION:
        {fastToBraking:1,breakingToFast:1};
      const eff=gap>0?gap*dir.fastToBraking:-gap*dir.breakingToFast;
      speedRaw=Math.max(0,1-eff/ANTIC_SPEED_RANGE);
    }
    const prevPk=mem[mem.length-1].p.pk;
    let hit=0;const nxW={};
    for(let i=0;i<mem.length-1;i++){
      if(mem[i].p.pk!==prevPk) continue;
      orderW+=mem[i+1].w;
      nxW[mem[i+1].p.pk]=(nxW[mem[i+1].p.pk]||0)+mem[i+1].w; // part 5a: report only
      if(mem[i+1].p.pk===cur.pk) hit+=mem[i+1].w;
    }
    if(orderW>0) orderRaw=hit/orderW;
    expNext=Object.keys(nxW).length?top(nxW):null;
  }
  const building=anticLineBuilding(cur,abPrev);
  const tun=anticTunnelHide(cur,mem);
  const sc=scoutForPitch(cur,abPrev,W,locRaw,typeRaw); // ML part 4: the scouting report
  const expPkScout=scoutExpectedType(pkSeen,W,sc); // part 5a: report only
  const expZone=scoutExpectedZone(zSeen,W,sc); // part 5d: report only
  const r={
    loc:building?0.5:anticBlend(sc.loc,sc.wLoc),
    type:anticBlend(sc.type,sc.wType)*(1-tun.hide),
    speed:anticBlend(speedRaw,W),
    order:anticBlend(orderRaw,orderW)
  };
  const A=ANTIC_W.loc*r.loc+ANTIC_W.type*r.type+ANTIC_W.speed*r.speed+ANTIC_W.order*r.order;
  const ceiling=scoutCeiling(ANTIC_CEILING[batterLevel]||0.55,sc); // ML part 4
  const E=(A-0.5)*2*ceiling;
  const A0=sc.on?A+ANTIC_W.loc*((building?0.5:anticBlend(locRaw,W))-r.loc)
    +ANTIC_W.type*(anticBlend(typeRaw,W)*(1-tun.hide)-r.type):A; // side reading: no report
  let timing='no expectation yet';
  if(gap!==null){
    if(Math.abs(gap)<=ANTIC_ON_TIME_MPH) timing='on time';
    else timing=(gap>0?'early ':'late ')+Math.round(Math.abs(gap))+' mph';
  }
  return {
    n:(typeof gameSeq!=='undefined'&&gameSeq?gameSeq.length:0)+abPrev.length+1,
    batterType:anticType(cur.batterType),inning:cur.inning,
    pk:cur.pk,spd:cur.spd,zk:cur.zk,
    expPk:expPk,expSpd:expSpd,expHt:expHt,memoryWeight:W,
    expNext:expNext,expPkScout:expPkScout, // part 5a: report only
    expZone:expZone, // part 5d: report only
    readings:r,building:building,
    tunnel:cur.tunnelData&&cur.tunnelData.detected?
      {partner:cur.tunnelData.prevPk,overlap:cur.tunnelData.length,
        hide:tun.hide,repeats:tun.repeats}:null,
    A:A,ceiling:ceiling,level:batterLevel,E:E,gap:gap,timing:timing,scout:sc,A0:A0,
    E0:(A0-0.5)*2*(ANTIC_CEILING[batterLevel]||0.55)
  };
}
// Called from throwPitch BEFORE the outcome, with the pitch's path and tunnel (C4).
function logAnticipation(pts3d,pk,zk,spd,tunnelData){
  window.__lastAnticipation=null; // part 3: never reuse the previous pitch's timing
  try{
    const cur={pk:pk,zk:zk,spd:spd,tunnelData:tunnelData,
      rp:pts3d&&pts3d.length?{x:pts3d[0].x,y:pts3d[0].y,z:pts3d[0].z}:null,
      batterType:(typeof secretBatterType!=='undefined'&&secretBatterType)?secretBatterType:
        (typeof batterType!=='undefined'?batterType:'GENERIC'),
      inning:typeof inningNumber!=='undefined'?inningNumber:1};
    const a=computeAnticipation(cur,typeof seq!=='undefined'&&seq?seq:[]);
    window.__lastAnticipation=a;
    if(!a||window.ANTICIPATION_LOG===false) return;
    const f=v=>v.toFixed(2);
    const exp=a.expPk?('expecting '+a.expPk+' ~'+Math.round(a.expSpd||0)+' mph'
      +(a.expHt?', '+a.expHt:'')):'no memory yet';
    const verdict=a.A<0.4?'fooled':a.A>0.6?'sitting on it':'mixed';
    const r=a.readings;
    const tn=a.tunnel?' · tunnel with '+a.tunnel.partner+' (overlap '+f(a.tunnel.overlap)
      +', hides '+Math.round(a.tunnel.hide*100)+'% of type, seen '+a.tunnel.repeats+'x)':'';
    console.log('ANTICIPATION #'+a.n+' ('+a.batterType+', inn '+a.inning+'): '+exp
      +'\n  pitch '+a.pk+' '+a.spd+' '+a.zk+' → loc '+f(r.loc)
      +(a.building?' (line building)':'')+' type '+f(r.type)+' speed '+f(r.speed)
      +' order '+f(r.order)+' → A '+f(a.A)+' ('+verdict+')'
      +'\n  ceiling '+f(a.ceiling)+' ('+a.level+') → E '+(a.E>-0.005?'+':'')
      +f(Math.abs(a.E)<0.005?0:a.E)
      +' · timing: '+a.timing+tn
      +(a.scout&&a.scout.on?' · scouting report '+Math.round(a.scout.share*100)+'% of it':''));
  }catch(e){console.log('ANTICIPATION error (no effect on the game):',e&&e.message);}
}
// B1 (A6 part 3, Nov 4): a foul's label comes from the batter's timing (A6 section 6).
// The foul itself was already drawn with the usual odds, so the total foul share is unchanged.
// Early (pitch more than 3 mph slower than expected) = PULLED; late (faster) = LATE;
// on time = STRAIGHT BACK; fastball family: a drawn STRAIGHT BACK stays, else PULLED.
// No expectation yet (first pitches): the drawn label is kept (Rafael, Nov 4, decision 1a).
const ANTIC_FAST_KEYS=['4FB','2FB','SK','CT'];
function applyFoulTiming(o){
  if(typeof o!=='string'||o.indexOf('FOUL (')!==0) return o;
  const a=window.__lastAnticipation;
  if(!a||a.gap===null||a.gap===undefined) return o;
  let t;
  if(a.gap>ANTIC_ON_TIME_MPH) t='FOUL (PULLED)';
  else if(a.gap<-ANTIC_ON_TIME_MPH) t='FOUL (LATE)';
  else if(ANTIC_FAST_KEYS.includes(a.pk)) // no extra random number (Rafael, Nov 6, option b)
    t=o==='FOUL (STRAIGHT BACK)'?o:'FOUL (PULLED)';
  else t='FOUL (STRAIGHT BACK)';
  a.foul={drawn:o,timed:t};
  return t;
}
// A6 part 4 (Nov 2026): anticipation applied to outcomes (A6 sections 4, 5 and 11).
// Turned off in this part: the repetition penalty and the tunnel reward (buildSimWeights),
// the speed-difference call and the old "wakes up" block. The strike counter still counts.
const ANTIC_OLD_WAKEUP_OFF=true;
// Starting values (A6 decision 5: the harness tunes them). E runs from -ceiling to +ceiling.
const ANTIC_EFFECT={strong:2.0,miss:-0.8,weak:-0.3,foul:0.5,swing:-0.4}; // strong: tuning round 1
// E of the pitch being thrown: logAnticipation sets it in throwPitch before the outcome.
function anticE(){
  const a=window.__lastAnticipation;
  return a&&typeof a.E==='number'&&isFinite(a.E)?a.E:0;
}
// Edge and chase swing chance x(1-0.4E): a batter sitting on it lays off, a fooled one chases.
function anticSwing(p,cap){
  const m=1+ANTIC_EFFECT.swing*anticE();
  return m===1?p:Math.min(cap,p*m);
}
// One place for all three zone paths (called from buildSimWeights in sim mode).
function applyAnticipation(w){
  const E=anticE();
  if(!E) return w;
  const m=k=>1+ANTIC_EFFECT[k]*E;
  w['STRONG CONTACT']=Math.max(1,(w['STRONG CONTACT']||1)*m('strong'));
  w['SWING & MISS']=Math.max(1,(w['SWING & MISS']||1)*m('miss'));
  w['WEAK CONTACT']=Math.max(1,(w['WEAK CONTACT']||1)*m('weak'));
  ['FOUL (STRAIGHT BACK)','FOUL (PULLED)','FOUL (LATE)'].forEach(k=>{
    if(w[k]!==undefined) w[k]=w[k]*m('foul');
  });
  return w;
}
// A6 part 5 (Nov 2026): "What the batter was sitting on" - the BATTER tab of the game report.
// Each sim pitch keeps what the batter expected (from logAnticipation, set before the outcome)
// and the runs allowed after it. A saved game gets batterAtBats, one entry per at-bat:
// {i: batter no., inn, h: 'R'/'L', t: batter type, p: [{pk, spd, zk, out: outcome, A, xPk,
// xSpd, xHt: expected pitch/mph/height, runs, c: count}, ...]} (objects, see ML part 1b).
// No outcome changes. Games without it (older or not sim) show no BATTER tab.
function batterReadForPitch(){
  if(typeof simMode==='undefined'||!simMode) return {};
  const a=window.__lastAnticipation;
  const sa=typeof totalScore!=='undefined'?totalScore:0;
  if(!a) return {sa:sa};
  const r2=x=>typeof x==='number'?Math.round(x*100)/100:null,rd=a.readings||{};
  return {sa:sa,br:[Math.round(a.A*100)/100,a.expPk||'',
    a.expSpd?Math.round(a.expSpd):0,a.expHt||''],
    bx:{rL:r2(rd.loc),rT:r2(rd.type),rS:r2(rd.speed),rO:r2(rd.order), // ML part 5a
      sh:r2(a.scout&&a.scout.on?a.scout.share:0),xPkS:a.expPkScout||'',xNx:a.expNext||'',
      xZk:a.expZone?a.expZone.top:'',xZm:a.expZone?a.expZone.map:''}}; // ML part 5d
}
const BATTER_AB_ENDINGS=['STRIKEOUT','WALK','SINGLE','DOUBLE','TRIPLE','HOME RUN',
  'GROUND OUT','POP FLY'];
function batterAtBatsForGame(pitches){
  if(!Array.isArray(pitches)||!pitches.some(p=>p&&p.br)) return {};
  const abs=[];
  let cur=null,prevSa=0;
  pitches.forEach(p=>{
    if(!cur){
      const t=p.batterType&&p.batterType!=='RANDOM'?p.batterType:'GENERIC';
      cur={i:abs.length+1,inn:p.inning||1,h:p.batterHand==='LHB'?'L':'R',t:t,p:[]};
      abs.push(cur);
    }
    let runs=0;
    if(typeof p.sa==='number'){runs=Math.max(0,p.sa-prevSa);prevSa=p.sa;}
    const b=p.br||[null,'',0,''];
    cur.p.push({pk:p.pk,spd:p.spd,zk:p.zk,out:p.outcome||'',A:b[0],xPk:b[1],xSpd:b[2],xHt:b[3],
      runs,c:p.count||'',...(p.bx||{})}); // c: count (ML part 3); bx: part 5a
    if(BATTER_AB_ENDINGS.includes(p.outcome)) cur=null;
  });
  return {batterAtBats:abs};
}
// Verdict from A: same thresholds as the console log (fooled < 0.40, sitting on it > 0.60).
function batterVerdict(A,expPk){
  if(A===null||A===undefined||!expPk) return {w:'NO MEMORY YET',c:'#94a3b8'};
  if(A<0.4) return {w:'FOOLED',c:'#16a34a'};
  if(A>0.6) return {w:'SITTING ON IT',c:'#dc2626'};
  return {w:'MIXED',c:'#d97706'};
}
function buildBatterTab(el,game){
  const abs=batterAtBatsAsRows(game&&game.batterAtBats); // ML part 1b
  if(!el) return;
  // The report is not in the page yet when this runs: find the button inside it.
  const btn=el.parentNode?el.parentNode.querySelector('#report-tab-BATTER'):null;
  if(!Array.isArray(abs)||!abs.length){if(btn) btn.style.display='none';return;}
  const ESC={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'};
  const esc=s=>String(s).replace(/[&<>"]/g,c=>ESC[c]);
  const nm=pk=>(typeof PITCHES!=='undefined'&&PITCHES[pk]&&PITCHES[pk].name)||pk;
  const cap=s=>String(s).toLowerCase().replace(/(^|[\s(])\w/g,m=>m.toUpperCase());
  const HITS=['SINGLE','DOUBLE','TRIPLE','HOME RUN'],XBH=['DOUBLE','TRIPLE','HOME RUN'];
  const TYPES={GENERIC:'Generic',FREE_SWINGER:'Free swinger',PATIENT:'Patient',
    LOW_BALL:'Low ball',HIGH_BALL:'High ball',PULL:'Pull'};
  const tag=(v,a)=>'<span style="display:inline-block;font-size:8px;font-weight:700;color:#fff;'
    +'padding:1px 5px;border-radius:3px;background:'+v.c+'">'+v.w
    +(a!==null&&a!==undefined&&v.w!=='NO MEMORY YET'?' '+Number(a).toFixed(2):'')+'</span>';
  const expTxt=(pk,mph,ht)=>pk?esc(nm(pk))+' ~'+mph+', '+esc(ht):'— (no memory yet)';
  const sum={FOOLED:[0,0,0],MIXED:[0,0,0],'SITTING ON IT':[0,0,0]};
  abs.forEach(ab=>{
    const k=ab.p[ab.p.length-1],v=batterVerdict(k[4],k[5]);
    if(!sum[v.w]) return;
    sum[v.w][0]++;
    if(HITS.includes(k[3])) sum[v.w][1]++;
    sum[v.w][2]+=ab.p.reduce((s,q)=>s+(q[8]||0),0);
  });
  let h='<div style="font-size:8px;color:#0c4a6e;letter-spacing:2px;font-weight:700;'
    +'margin:0 0 6px 0;">WHAT THE BATTER WAS SITTING ON — KEY PITCH OF EACH AT-BAT</div>'
    +'<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:8px;">';
  [['FOOLED','#16a34a'],['MIXED','#d97706'],['SITTING ON IT','#dc2626']].forEach(x=>{
    const s=sum[x[0]];
    h+='<div style="background:#f0f9ff;border:0.5px solid #bae6fd;border-radius:6px;padding:8px;'
      +'text-align:center;"><div style="font-family:\'Bebas Neue\',sans-serif;font-size:22px;'
      +'color:'+x[1]+';">'+s[0]+'</div><div style="font-size:7px;color:#0c4a6e;letter-spacing:1px;'
      +'font-weight:600;">'+x[0]+'</div><div style="font-size:9px;color:#64748b;">'+s[1]+' hits'
      +(s[2]?' · '+s[2]+' runs':'')+'</div></div>';
  });
  h+='</div><div style="font-size:9px;color:#64748b;margin-bottom:6px;">'
    +'<span style="color:#16a34a;">■</span> Strikeout &nbsp; '
    +'<span style="color:#ca8a04;">■</span> Extra-base hit &nbsp; '
    +'<span style="color:#dc2626;">■</span> Drove in runs</div>';
  let inn=null;
  abs.forEach(ab=>{
    if(ab.inn!==inn){
      inn=ab.inn;
      h+='<div style="font-family:\'Bebas Neue\',sans-serif;font-size:16px;color:#0c4a6e;'
        +'letter-spacing:1px;margin:12px 0 6px;">INNING '+esc(inn)+'</div>';
    }
    const k=ab.p[ab.p.length-1],v=batterVerdict(k[4],k[5]);
    const runs=ab.p.reduce((s,q)=>s+(q[8]||0),0);
    const ended=BATTER_AB_ENDINGS.includes(k[3]);
    let edge='#bae6fd',bg='#ffffff';
    if(runs>0){edge='#dc2626';bg='#fef2f2';}
    else if(XBH.includes(k[3])){edge='#ca8a04';bg='#fffbeb';}
    else if(k[3]==='STRIKEOUT') edge='#16a34a';
    const res=(ended?esc(cap(k[3])):'Not finished')
      +(runs?' <span style="color:#dc2626;">★ '+runs+' run'+(runs>1?'s':'')+'</span>':'');
    h+='<details style="border:0.5px solid #bae6fd;border-left:4px solid '+edge+';'
      +'border-radius:6px;margin-bottom:6px;background:'+bg+';">'
      +'<summary style="list-style:none;padding:8px 10px;cursor:pointer;">'
      +'<div style="display:flex;justify-content:space-between;gap:6px;font-size:11px;">'
      +'<div style="font-weight:700;">#'+ab.i+' <span style="color:#64748b;font-weight:500;">· '
      +ab.h+'HB · '+esc(TYPES[ab.t]||cap(String(ab.t).replace(/_/g,' ')))+'</span></div>'
      +'<div style="font-weight:700;white-space:nowrap;">'+res+' ▸</div></div>'
      +'<div style="margin-top:5px;font-size:10px;line-height:1.5;">'
      +'<b style="font-size:8px;letter-spacing:1px;color:#0c4a6e;">KEY</b> '
      +esc(k[0])+' '+esc(k[1])+' '+esc(k[2])+' — expected '+(k[5]?expTxt(k[14]||k[5],k[6],k[7])
        :(k[14]?esc(nm(k[14]))+' (scouting report)':expTxt('',0,'')))+' — '
      +tag(v,k[4])+(k[13]!==undefined&&k[13]!==null?' <span style="font-size:10px;color:#64748b;">'
        +'· scouting report '+Math.round(100*k[13])+'% of it</span>':'')+'</div></summary>'
      +batterExpectTable(k,nm,esc)
      +'<table style="width:100%;border-collapse:collapse;font-size:9.5px;margin:0 0 6px;">'
      +'<tr style="font-size:7px;letter-spacing:1px;color:#0c4a6e;text-align:left;">'
      +'<th style="padding:4px 6px;">#</th><th>THREW</th><th>EXPECTED</th><th>READ</th>'
      +'<th>RESULT</th></tr>';
    ab.p.forEach((q,j)=>{
      const kv=batterVerdict(q[4],q[5]),last=j===ab.p.length-1;
      const td='<td style="padding:4px 6px;border-top:0.5px solid #e2e8f0;">';
      h+='<tr style="'+(last?'font-weight:700;background:#f0f9ff;':'')+'">'
        +td+(j+1)+'</td>'+td+esc(q[0])+' '+esc(q[1])+' '+esc(q[2])+'</td>'
        +td+'<span style="color:#64748b;">'+(q[5]?esc(q[14]||q[5])+' ~'+q[6]+', '+esc(q[7])
          :(q[14]?esc(q[14])+' (report)':'—'))+'</span></td>'+td+tag(kv,q[4])
        +(q[13]!==undefined&&q[13]!==null?' <span style="color:#64748b;">report '
          +Math.round(100*q[13])+'%</span>':'')+'</td>'
        +td+esc(cap(q[3]))+(q[8]?' · '+q[8]+' run'+(q[8]>1?'s':''):'')+'</td></tr>';
    });
    h+='</table></details>';
  });
  h+='<div style="font-size:9px;color:#64748b;margin-top:10px;">Read: how well the pitch matched '
    +'what the batter expected (A, 0–1). Fooled below 0.40, mixed 0.40–0.60,'
    +' sitting on it above 0.60. Expected height only (up / middle / down). Report: how much of'
    +' his guess came from the scouting report (your past games); games before Nov 30 don\'t'
    +' have it.</div>';
  el.innerHTML=h;
}
// ML part 5d: the key pitch, reading by reading - what the batter expected, what you threw,
// and how ready he was for each part (0.5 = neutral). Only games saved from v86 have it.
// ML part 5d: the saved "where he looked" (9 percents) as a zone map, or null.
function batterLookDist(m){
  if(typeof m!=='string'||!m) return null;
  const v=m.split(',').map(Number);
  if(v.length!==9||v.some(isNaN)) return null;
  const d={};BATTER_BOXES.forEach((b,i)=>{d[b]=v[i]/100;});
  return d;
}
function batterLookMap(dist,who){
  return '<div style="display:inline-block;vertical-align:middle;margin-right:6px;" title="'
    +(who==='he'?'Where he looked':'Where you threw')+'">'+scMiniMap(dist,12)+'</div>';
}
function batterExpectTable(k,nm,esc){
  if(k[9]===undefined||k[9]===null) return '';
  const ht=function(h){return h==='up'?'high':(h==='down'?'low':(h?'middle':'—'));};
  const thrown=typeof scoutHeight==='function'?scoutHeight(k[2]):null;
  const pc=function(r){return typeof r==='number'?Math.round(100*r):null;};
  const looked=batterLookDist(k[17]); // part 5d: where he looked (new games only)
  const threwMap={};threwMap[batterNearestBox(k[2])||'MM']=1;
  const cell='padding:5px 8px;border-top:0.5px solid #e2e8f0;';
  const row=function(name,exp,threw,r){const p=pc(r);
    const c=p===null?'#64748b':(p>=60?'#dc2626':(p<=40?'#16a34a':'#d97706'));
    return '<tr><td style="'+cell+'color:#64748b;">'+name+'</td><td style="'+cell+'">'+exp
      +'</td><td style="'+cell+'">'+threw+'</td><td style="'+cell+'text-align:right;'
      +'font-weight:700;color:'+c+';">'+(p===null?'—':p+'%')+'</td></tr>';};
  return '<div style="margin:0 10px 8px;padding:8px;background:#f8fafc;border-radius:6px;'
    +'font-size:11px;"><div style="font-weight:700;color:#0c4a6e;margin-bottom:4px;">'
    +'How the batter read the key pitch</div>'
    +'<table style="width:100%;border-collapse:collapse;font-size:11px;">'
    +'<tr style="font-size:10px;color:#0c4a6e;text-align:left;"><th style="padding:3px 8px;"></th>'
    +'<th style="padding:3px 8px;">He expected</th><th style="padding:3px 8px;">You threw</th>'
    +'<th style="padding:3px 8px;text-align:right;">Ready</th></tr>'
    +(looked?row('Location',batterLookMap(looked,'he')+esc(ht(scoutHeight(k[16])))
      +' <span style="color:#64748b;">(top: '+esc(k[16])+')</span>',
      batterLookMap(threwMap,'you')+esc(ht(thrown))+' <span style="color:#64748b;">('
      +esc(k[2])+')</span>',k[9])
      :row('Location',esc(ht(k[7]))+' <span style="color:#64748b;">(height only)</span>',
      esc(ht(thrown))+' <span style="color:#64748b;">('+esc(k[2])+')</span>',k[9]))
    +row('Pitch type',esc(nm(k[14]||k[5]||'—'))+' <span style="color:#64748b;">(top guess)'
      +'</span>',esc(nm(k[0])),k[10])
    +row('Speed',k[6]?'~'+esc(k[6])+' mph':'—',esc(k[1])+' mph',k[11])
    +row('Sequence',k[15]?esc(nm(k[15]))+' next':'—',esc(nm(k[0])),k[12])
    +'</table><div style="color:#475569;margin-top:6px;line-height:1.5;">'
    +(typeof k[13]==='number'?'<b>'+Math.round(100*k[13])+'%</b> of his guess came from the '
      +'scouting report (your past games); the rest from this game. ':'')
    +'<b>Ready</b> = how much he was leaning toward what you actually threw. 100% = all-in, '
    +'50% = no lean, below 50% = leaning the wrong way. A right top guess can still be a weak '
    +'one. Location and speed count most (30% each), then pitch type (25%) and sequence (15%).'
    +'<div style="margin-top:4px;"><span style="color:#16a34a;font-weight:700;">green</span> = '
    +'not ready (good for you) · <span style="color:#d97706;font-weight:700;">orange</span> = '
    +'in between · <span style="color:#dc2626;font-weight:700;">red</span> = ready</div>'
    +(looked?'<div style="margin-top:4px;">Location maps: brighter = where he looked more. '
      +'Pitches just outside the zone count toward the nearest box.</div>'
      :'<div style="margin-top:4px;">Older game: only the height he expected was saved.</div>')
    +'</div></div>';
}
// ── ML part 1b: at-bat pitches as objects (Firestore refuses a list inside a list) ──
// Games saved from v80 to v82 on a device still have each pitch as a list; both shapes are read.
function atBatPitchObject(q){
  if(!Array.isArray(q)) return q;
  return {pk:q[0],spd:q[1],zk:q[2],out:q[3],A:q[4],xPk:q[5],xSpd:q[6],xHt:q[7],runs:q[8]};
}
function atBatPitchRow(q){
  if(Array.isArray(q)||!q) return q;
  return [q.pk,q.spd,q.zk,q.out,q.A,q.xPk,q.xSpd,q.xHt,q.runs,
    q.rL,q.rT,q.rS,q.rO,q.sh,q.xPkS,q.xNx, // 9-15: ML part 5a fields (new games only)
    q.xZk,q.xZm]; // 16-17: ML part 5d (where he looked; new games only)
}
// The BATTER tab reads rows (lists); this turns either shape into rows.
function batterAtBatsAsRows(abs){
  if(!Array.isArray(abs)) return abs;
  return abs.map(ab=>Object.assign({},ab,{p:(ab.p||[]).map(atBatPitchRow)}));
}
// A copy of the game that Firestore accepts (at-bat pitches as objects).
function firestoreSafeGame(g){
  if(!g||!Array.isArray(g.batterAtBats)) return g;
  return Object.assign({},g,{batterAtBats:g.batterAtBats.map(ab=>
    Object.assign({},ab,{p:(ab.p||[]).map(atBatPitchObject)}))});
}
// Saves one game to Firestore and says so in the console if Firestore refuses it.
function saveGameToFirestore(game){
  fbSaveGameHistory(firestoreSafeGame(game)).then(function(r){
    if(r&&!r.success) console.warn('Firestore game save failed:',r.error);
  }).catch(function(e){console.warn('Firestore game history sync failed:',e);});
}
// ── ML part 4: the batter uses the scouting report (ml-scouting-design.md §8 part 4) ──
// The report counts like extra memory the batter brings into the game: strength x
// SCOUT_MEMORY pitches (strength = trust x predictability). Today's memory adds on top, so
// the report's share shrinks as the game goes on but never disappears. It feeds the type
// reading (count + last one or two pitches) and the location reading (zone, height and side
// by count only: location sequences are for the pitcher, Rafael Nov 20). Speed stays in-game.
// Starting values, unverified (to be tuned with the harness):
const SCOUT_MEMORY=20; // a fully trusted, fully predictable report = 20 pitches of memory
const SCOUT_CEILING={  // how hard a scouting batter can act on it (Rafael, Nov 13)
  rec10:0.45,rec12:0.45,club10:0.50,club12:0.55,comp13:0.65,
  hsjv:0.75,hsvar:0.85,college:0.92,pro:1.00
};
const ML_OLD_GAME_OFF=true; // the old ML no longer changes edge swings (its reports stay)
// The report the batter brings in: the harness sets window.__scoutOverride (null = off);
// otherwise this player's report saved on this device (parsed again only when it changes).
function scoutReportNow(){
  if('__scoutOverride' in window) return window.__scoutOverride;
  try{
    const id=typeof currentPlayerId==='function'?currentPlayerId():null;
    if(!id) return null;
    const key='pitchseq-scout-'+id,raw=localStorage.getItem(key);
    if(!raw) return null;
    const c=window.__scoutCache;
    if(c&&c.key===key&&c.raw===raw) return c.r;
    const r=JSON.parse(raw);
    window.__scoutCache={key:key,raw:raw,r:r};
    return r;
  }catch(e){return null;}
}
function scoutMix(raw,w,s,ws){return (w+ws)>0?(w*raw+ws*s)/(w+ws):raw;}
// Readings for this pitch with the report mixed in. Without a usable report it returns
// today's readings unchanged (on:false), so anticipation is exactly as before.
function scoutForPitch(cur,abPrev,W,locRaw,typeRaw){
  const off={on:false,loc:locRaw,type:typeRaw,wLoc:W,wType:W,share:0};
  try{
    const R=scoutReportNow();
    if(!R||!R.tables||!R.strength||typeof scoutTypeDist!=='function') return off;
    const wT=SCOUT_MEMORY*Math.max(0,R.strength.type||0);
    const wL=SCOUT_MEMORY*Math.max(0,R.strength.loc||0);
    if(!(wT>0)&&!(wL>0)) return off;
    const T=Object.assign({arsenal:[]},R.tables);
    const c=(typeof ballCount!=='undefined'?ballCount:0)+'-'
      +(typeof strikeCount!=='undefined'?strikeCount:0);
    const n=abPrev.length,p1=n>0?abPrev[n-1].pk:null,p2=n>1?abPrev[n-2].pk:null;
    const sDist=scoutTypeDist(T,c,p1,p2),sType=sDist[cur.pk]||0; // sDist kept (part 5a)
    const h=scoutHeight(cur.zk),s=scoutSide(cur.zk);
    const zD=scoutLocDist(T,c,null); // zD kept (part 5d)
    const sLoc=0.4*(zD[cur.zk]||0)
      +0.3*(h?scoutLocDist(T,c,scoutHeight)[h]||0:0)+0.3*(s?scoutLocDist(T,c,scoutSide)[s]||0:0);
    const shT=(W+wT)>0?wT/(W+wT):0,shL=(W+wL)>0?wL/(W+wL):0;
    return {on:true,loc:scoutMix(locRaw,W,sLoc,wL),type:scoutMix(typeRaw,W,sType,wT),
      wLoc:W+wL,wType:W+wT,share:(shT+shL)/2,sType:sType,sLoc:sLoc,wT:wT,wL:wL,sDist:sDist,
      zDist:zD};
  }catch(e){return off;}
}
// ML part 5a (reports only): the pitch type the batter expected with the report mixed in,
// weighted exactly as the type reading (today's memory W, the report's wT).
function scoutExpectedType(pkW,W,sc){
  try{
    const wT=sc&&sc.on&&sc.sDist?sc.wT||0:0,tot=W+wT;
    if(!(tot>0)) return null;
    const all={};
    Object.keys(pkW||{}).forEach(k=>{all[k]=(all[k]||0)+pkW[k]/tot;});
    if(wT>0) Object.keys(sc.sDist).forEach(k=>{all[k]=(all[k]||0)+wT*(sc.sDist[k]||0)/tot;});
    const ks=Object.keys(all);
    return ks.length?ks.reduce((a,b)=>all[a]>=all[b]?a:b):null;
  }catch(e){return null;} // never stops anticipation
}
// ML part 5d (reports only): where the batter looked, with the report mixed in, weighted
// exactly as the location reading (today's memory W, the report's wL). Zones outside the 9
// boxes count toward the nearest box. Returns {top: zone, map: 9 percents} or null.
function scoutExpectedZone(zW,W,sc){
  try{
    const wL=sc&&sc.on&&sc.zDist?sc.wL||0:0,tot=W+wL;
    if(!(tot>0)) return null;
    const all={};
    Object.keys(zW||{}).forEach(k=>{all[k]=(all[k]||0)+zW[k]/tot;});
    if(wL>0) Object.keys(sc.zDist).forEach(k=>{all[k]=(all[k]||0)+wL*(sc.zDist[k]||0)/tot;});
    const ks=Object.keys(all).filter(k=>anticPos(k));
    if(!ks.length) return null;
    const top=ks.reduce((a,b)=>all[a]>=all[b]?a:b);
    const box={};
    ks.forEach(k=>{const b=batterNearestBox(k);box[b]=(box[b]||0)+all[k];});
    return {top:top,map:BATTER_BOXES.map(b=>Math.round(100*(box[b]||0))).join(',')};
  }catch(e){return null;}
}
// The 9 boxes in the order the app shows them (catcher's POV, as SC_ROWS).
const BATTER_BOXES=['TR','TM','TL','MR','MM','ML','BR','BM','BL'];
function batterNearestBox(zk){
  const p=anticPos(zk);if(!p) return null;
  return BATTER_BOXES.reduce((a,b)=>{const pa=anticPos(a),pb=anticPos(b);
    return Math.hypot(pb.x-p.x,pb.y-p.y)<Math.hypot(pa.x-p.x,pa.y-p.y)?b:a;});
}
// The ceiling mixes the level's in-game ceiling with the scouting ceiling by the report's share.
function scoutCeiling(base,sc){
  if(!sc||!sc.on) return base;
  const s=SCOUT_CEILING[typeof batterLevel!=='undefined'?batterLevel:'']||base;
  return (1-sc.share)*base+sc.share*Math.max(base,s);
}
// ── ML part 5c: CAREER "WHAT THE BATTER HAS LEARNED" from the scouting report ──
// Read-only: draws what scoutReportView (ml.js) returns; changes nothing in the game.
const SCOUT_CAREER_OLD=false; // the old ML section stays in the code until the old ML is removed
const SC_ROWS=[['TR','TM','TL'],['MR','MM','ML'],['BR','BM','BL']]; // catcher's POV, as the app
function scEsc(s){return String(s).replace(/[&<>"]/g,function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function scPct(x){return Math.round(100*(x||0))+'%';}
function scHeightWord(v){return v==='up'?'high':(v==='down'?'low':'in the middle');}
// "59% of your pitches are low in the zone" etc. (no left/right words; side uses a heat map)
function scPhrase(t){
  const p='<b>'+scPct(t.share)+'</b>';
  if(t.kind==='type') return p+' of your pitches are <b>'+scEsc(t.value)+'</b>';
  if(t.kind==='height') return p+' of your pitches are <b>'+scHeightWord(t.value)
    +'</b> in the zone';
  if(t.kind==='side') return t.value==='M'
    ?p+' of your pitches are over the <b>middle</b> of the plate'
    :p+' of your pitches go to <b>one side</b> of the plate';
  return 'after a <b>'+scEsc(t.key)+'</b>, '+p+' of the time you throw <b>'+scEsc(t.value)+'</b>';
}
function scCost(t){
  const c=t.cost;
  const where=c.runGames>0&&c.runGames===c.games&&c.innings>0?c.innings+' innings in '+c.games
    +' games':c.games+' games';
  const n=function(k,one,many){return k+' '+(k===1?one:many);};
  return n(c.hits,'hit','hits')+' and '+n(c.runs,'run','runs')+' off '
    +n(c.pitches,'pitch','pitches')+', across '+where;
}
function scMiniMap(dist,size){
  const vals=[];SC_ROWS.forEach(function(r){r.forEach(function(z){vals.push((dist||{})[z]||0);});});
  const mx=Math.max.apply(null,vals.concat([0.0001]));
  return '<div style="display:grid;grid-template-columns:repeat(3,'+size+'px);gap:1px;'
    +'background:#0f172a;padding:2px;border-radius:3px;">'
    +vals.map(function(v){return '<div style="height:'+size+'px;background:rgba(34,197,94,'
      +Math.max(0.08,v/mx).toFixed(2)+');"></div>';}).join('')+'</div>';
}
function scSub(text){
  return '<div style="font-size:9px;color:#92400e;font-weight:700;letter-spacing:1px;'
    +'margin:10px 0 4px 0;text-transform:uppercase;">'+text+'</div>';
}
function scTellRow(t,withCount){
  const left=withCount?'<div style="font-size:10px;font-weight:700;color:#0c4a6e;min-width:44px;">'
    +(t.kind==='sequence'?'':scEsc(t.key))+'</div>':'';
  const base=t.lift!==null&&t.lift!==undefined?' <span style="color:#64748b;">(overall '
    +scPct(t.share-t.lift)+')</span>':'';
  const flag=t.counts?'':'<div style="font-size:8px;color:#64748b;">mostly from one game · '
    +'not ranked</div>';
  const map=t.kind==='side'&&t.map?scMiniMap(t.map,9):'';
  return '<div style="display:flex;gap:8px;align-items:center;padding:5px 6px;margin-bottom:4px;'
    +'border-radius:4px;background:#fff1f0;">'+left
    +'<div style="flex:1;"><div style="font-size:9px;color:#0c4a6e;">'+scPhrase(t)+base+'</div>'
    +'<div style="font-size:8px;color:#991b1b;font-weight:700;">'+scCost(t)+'</div>'+flag+'</div>'
    +map+'</div>';
}
function scTakeaway(V,overall){
  const top=V.tells.filter(function(t){return t.counts;})[0];
  if(top) return 'The batter reads you best '+(top.kind==='sequence'?'':'on '+scEsc(top.key)+': ')
    +scPhrase(top)+'.';
  if(overall.length) return 'The batter reads you from your overall mix: '
    +overall.map(scPhrase).join(' and ')+'. No single count gives you away more than that.';
  return 'The batter can\'t read you much better than a blind guess. Keep mixing.';
}
// One entry per row of V.overTime (row i is game i+1 of the same sorted list): innings and
// hits + runs per inning, plus the 5-game average weighted by innings (Rafael, Dec 1).
function scGameRows(V,allGames){
  const gs=(allGames||[]).filter(scoutHasData).slice()
    .sort(function(a,b){return (a.date||0)-(b.date||0);}).slice(-SCOUT_MAX_GAMES);
  const G=V.overTime.map(function(r,i){const g=gs[i+1]||{},inn=g.innings||0;
    return {inn:inn,hr:(g.hits||0)+(g.runsAllowed||0),dmg:inn>0?((g.hits||0)
      +(g.runsAllowed||0))/inn:null};});
  G.forEach(function(x,i){let a=0,b=0;G.slice(Math.max(0,i+1-VIEW_SMOOTH),i+1)
    .forEach(function(y){a+=y.hr;b+=y.inn;});x.dmgAvg=b>0?a/b:null;});
  return G;
}
// One dark panel (Rafael, Dec 1): top, how well the batter read his pitches (green, pitch type
// or location); legend in between; bottom, same games, hits + runs per inning (yellow).
function scChart(rows,G,W,mode){
  const k=mode==='loc'?'locAvg':'typeAvg',k1=mode==='loc'?'loc':'type';
  const pts=rows.filter(function(r){return r[k]!==null;});
  if(pts.length<2) return '<div style="font-size:11px;color:#94a3b8;">'
    +'The chart starts after 5 games.</div>';
  W=Math.max(260,Math.round(W||300));
  // scale by the 5-game line; a rare high single game sits at the top edge (Rafael, Dec 1)
  const H=120,X0=30,mx=Math.max(20,Math.ceil(Math.max.apply(null,rows.map(function(r){
    return r[k]||0;}))*100/10)*10);
  const x=function(i){return (X0+i*(W-X0-6)/Math.max(1,rows.length-1)).toFixed(1);};
  const y=function(v){return (H-8-Math.min(mx,Math.max(0,100*v))*(H-16)/mx).toFixed(1);};
  const axis=function(yy,label){return '<line x1="'+X0+'" y1="'+yy+'" x2="'+(W-6)+'" y2="'+yy
    +'" stroke="#1e293b"/><text x="0" y="'+(+yy+4)+'" font-size="10" fill="#94a3b8">'+label
    +'</text>';};
  // game numbers on the shared x-axis (Rafael, Dec 1): row i is game i+2 (G1 = first game),
  // a tick every 5, 10, 20 or 50 games so labels stay about 60 px apart
  const step=[5,10,20,50,100].filter(function(t){
    return t*(W-X0-6)/Math.max(1,rows.length-1)>=60;})[0]||100;
  const ticks=rows.map(function(r,i){return i;}).filter(function(i){return (i+2)%step===0;});
  const guides=function(h){return ticks.map(function(i){return '<line x1="'+x(i)+'" y1="0" x2="'
    +x(i)+'" y2="'+h+'" stroke="#1e293b" stroke-dasharray="2 3"/>';}).join('');};
  const title=function(color,t,sub){return '<div style="font-size:11px;font-weight:700;'
    +'letter-spacing:1px;color:'+color+';">'+t+'</div><div style="font-size:11px;color:#94a3b8;'
    +'margin-bottom:4px;">'+sub+'</div>';};
  const mark=function(m,t){return '<span style="display:inline-flex;gap:6px;align-items:center;'
    +'margin-right:14px;">'+m+t+'</span>';};
  let s=title('#4ade80','HOW WELL THE BATTER READ YOUR '+(mode==='loc'?'LOCATIONS':'PITCH TYPES'),
    'Could he guess it from your earlier games? Higher = easier to read. 0% = no better than '
    +'a blind guess.')
    +'<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="img" '
    +'aria-label="How well the batter read your pitches, game by game">'+guides(H);
  [0,mx/2,mx].forEach(function(v){s+=axis(y(v/100),Math.round(v)+'%');});
  rows.forEach(function(r,i){if(r[k1]===null||r[k1]===undefined) return;
    const rad=Math.min(7,2+0.9*((G[i]&&G[i].inn)||1));
    s+='<circle cx="'+x(i)+'" cy="'+y(r[k1])+'" r="'+rad.toFixed(1)
      +'" fill="#cbd5e1" opacity="0.85"/>';});
  s+='<polyline points="'+rows.map(function(r,i){return r[k]===null?null:x(i)+','+y(r[k]);})
    .filter(Boolean).join(' ')+'" fill="none" stroke="#22c55e" stroke-width="3"/></svg>'
    +'<div style="border-top:1px solid #1e293b;border-bottom:1px solid #1e293b;padding:6px 0;'
    +'margin:6px 0;font-size:11px;color:#cbd5e1;line-height:1.8;">'
    +mark('<span style="width:18px;height:3px;background:#22c55e;"></span>','How readable ('
      +VIEW_SMOOTH+'-game average)')
    +mark('<span style="width:10px;height:10px;border-radius:50%;background:#cbd5e1;"></span>',
      'One game; bigger dot = longer outing')
    +mark('<span style="width:18px;height:3px;background:#facc15;"></span>','Hits + runs per '
      +'inning ('+VIEW_SMOOTH+'-game average)')+'</div>';
  const H2=80,dm=Math.max(1,Math.ceil(Math.max.apply(null,G.map(function(g){
    return g.dmgAvg||0;}))));
  const y2=function(v){return (H2-8-Math.min(dm,Math.max(0,v))*(H2-16)/dm).toFixed(1);};
  s+=title('#facc15','HOW THE BATTER DID AGAINST YOUR PITCHES','Hits + runs per inning, same '
    +'games. Higher = more damage.')
    +'<svg width="'+W+'" height="'+(H2+16)+'" viewBox="0 0 '+W+' '+(H2+16)+'" role="img" '
    +'aria-label="Hits and runs per inning, game by game">'+guides(H2);
  [0,dm/2,dm].forEach(function(v){s+=axis(y2(v),(Math.round(v*10)/10).toString());});
  ticks.forEach(function(i){s+='<text x="'+x(i)+'" y="'+(H2+12)+'" font-size="10" '
    +'fill="#94a3b8" text-anchor="middle">G'+(i+2)+'</text>';});
  s+='<polyline points="'+G.map(function(g,i){return g.dmgAvg===null?null:x(i)+','+y2(g.dmgAvg);})
    .filter(Boolean).join(' ')+'" fill="none" stroke="#facc15" stroke-width="3"/></svg>'
    +'<div style="font-size:11px;color:#94a3b8;text-align:center;">Game (oldest → newest)</div>';
  return s;
}
// The last 10 games of 2+ innings in four boxes, split at his own middle (median) values.
function scBoxes(rows,G){
  const med=function(a){const b=a.slice().sort(function(p,q){return p-q;});
    return b.length?b[Math.floor((b.length-1)/2)]:0;};
  const E=[];rows.forEach(function(r,i){const g=G[i]||{};
    const rd=[r.type,r.loc].filter(function(v){return v!==null&&v!==undefined;});
    if(g.inn>=2&&g.dmg!==null&&rd.length) E.push({read:rd.reduce(function(a,b){return a+b;},0)
      /rd.length,dmg:g.dmg});});
  let h='<div style="font-size:11px;color:#475569;margin:2px 0 4px 0;">'
    +'Your last 10 games of 2+ innings:</div>';
  if(E.length<4) return h+'<div style="font-size:11px;color:#475569;">Needs at least 4 games of '
    +'2+ innings.</div>';
  const mr=med(E.map(function(e){return e.read;})),md=med(E.map(function(e){return e.dmg;}));
  const c={hf:0,hm:0,ef:0,em:0};
  E.slice(-10).forEach(function(e){c[(e.read<=mr?'h':'e')+(e.dmg<=md?'f':'m')]++;});
  const b=function(n,bg,fg,title,text){return '<div style="background:'+bg+';color:'+fg
    +';border-radius:6px;padding:8px;font-size:11px;line-height:1.4;"><b>'+title+' · '+n
    +(n===1?' game':' games')+'</b><br>'+text+'</div>';};
  return h+'<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;">'
    +b(c.hf,'#dcfce7','#166534','Hard to read, few hits','Mixing well and it worked')
    +b(c.hm,'#fef3c7','#92400e','Hard to read, many hits',
      'All over the place, or mixing because nothing worked')
    +b(c.ef,'#f1f5f9','#475569','Easy to read, few hits','Predictable but getting away with it')
    +b(c.em,'#fee2e2','#991b1b','Easy to read, many hits','Predictable and punished')
    +'</div><div style="font-size:10px;color:#64748b;margin-top:4px;">Split at your own middle '
    +'values across your games of 2+ innings. Moving together doesn\'t prove one caused the '
    +'other.</div>';
}
function scChartNote(rows){
  const r=rows.filter(function(x){return x.typeAvg!==null;});
  if(r.length<2) return '';
  const now=r[r.length-1],peak=r.reduce(function(a,b){return b.typeAvg>a.typeAvg?b:a;});
  const d=new Date(peak.date);
  return '<b>What it means:</b> your pitch-type read is '+scPct(now.typeAvg)
    +' now; its highest was '
    +scPct(peak.typeAvg)+' ('+(d.getMonth()+1)+'/'+d.getDate()+'). '
    +(now.typeAvg<peak.typeAvg-0.05?'The batter reads you less than he did then.'
      :'Mix more to bring it down.');
}
// Heat maps for all 12 counts: green = where you throw, white dots = more hits than usual.
function scMaps(V,view,pk){
  // bigger cards and text (Rafael, Dec 1): 6 per row on a laptop, 2 per row on a phone
  let h='<div style="display:grid;'
    +'grid-template-columns:repeat(auto-fill,minmax(min(210px,46%),1fr));gap:8px;">';
  VIEW_COUNTS.forEach(function(c){
    const m=((V.maps[c]||{})[pk])||{};
    let mx=0,mxH=0,topN=null,topH=null,cn=0,ch=0;
    Object.keys(m).forEach(function(z){cn+=m[z].n;ch+=m[z].hits;});
    const avg=cn?ch/cn:0; // his hit rate in this count (all spots)
    // a dot only where the hit rate is above his average in this count (Rafael, Dec 1)
    const dotOK=function(v){return v.n>=5&&v.hits>0&&v.hits/v.n>avg;};
    SC_ROWS.forEach(function(r){r.forEach(function(z){const v=m[z]||{n:0,hits:0};
      if(v.n>mx){mx=v.n;topN=z;}if(dotOK(v)&&v.hits>mxH){mxH=v.hits;topH=z;}});});
    const hot=topN&&topN===topH&&mxH>=2;
    const star=V.tells.some(function(t){return t.counts&&t.key===c;})?' ★':'';
    const mix={};Object.keys(V.maps[c]||{}).forEach(function(k){if(k==='*') return;
      Object.keys(V.maps[c][k]).forEach(function(z){mix[k]=(mix[k]||0)+V.maps[c][k][z].n;});});
    const tot=Object.keys(mix).reduce(function(a,k){return a+mix[k];},0);
    const mixTxt=Object.keys(mix).sort(function(a,b){return mix[b]-mix[a];}).slice(0,3)
      .map(function(k){return k+' '+Math.round(100*mix[k]/(tot||1));}).join(' · ');
    const few=cn<20; // few pitches: faded, so one pitch doesn't read as a habit (Rafael, Dec 1)
    // few pitches: dashed border, dimmer boxes and a label, card stays dark (Rafael, Dec 1)
    h+='<div style="background:#0f172a;border:1px '+(few?'dashed #64748b':'solid '
      +(hot?'#dc2626':'#1e293b'))+';border-radius:6px;padding:6px;">'
      +'<div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;'
      +'margin-bottom:4px;'
      +'color:#e2e8f0;"><span>'+c+'</span><span style="color:#fbbf24;">'+star+'</span></div>'
      +(few?'<div style="font-size:11px;color:#facc15;margin-bottom:4px;">Only '+cn
        +(cn===1?' pitch':' pitches')+' — not a habit yet</div>':'')
      +'<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:1px;">';
    SC_ROWS.forEach(function(r){r.forEach(function(z){
      const v=m[z]||{n:0,hits:0},a=(view==='hit'?0.08:Math.max(0.08,mx?v.n/mx:0))*(few?0.5:1);
      const dot=view!=='throw'&&dotOK(v)?Math.round(8+14*v.hits/Math.max(1,mxH))+'px':'0';
      h+='<div style="height:34px;background:rgba(34,197,94,'+a.toFixed(2)+');display:flex;'
        +'align-items:center;justify-content:center;"><div style="width:'+dot+';height:'+dot+';'
        +'border-radius:50%;background:#fff;border:'+(dot==='0'?'0':'1.5px solid #0f172a')
        +';"></div></div>';
    });});
    h+='</div><div style="font-size:11px;color:#cbd5e1;margin-top:4px;">'
      +cn+(cn===1?' pitch':' pitches')+'</div>'
      +'<div style="font-size:11px;color:#cbd5e1;">'+(tot?scEsc(mixTxt):'no pitches')+'</div>'
      +(hot?'<div style="font-size:11px;color:#fca5a5;font-weight:700;">'
        +'most-used spot = most hits</div>'
        :'')+'</div>';
  });
  return h+'</div>';
}
function renderScoutCareer(careerTab,allGames,cLabel,opt){
  try{
    const PR=!!(opt&&opt.print); // ML part 5f: PDF copy (no buttons; both charts; all pitches)
    if(typeof scoutReportView!=='function') return;
    const prof=typeof getProfile==='function'?getProfile():null;
    const ars=prof&&Array.isArray(prof.arsenal)?prof.arsenal:[];
    const id=typeof currentPlayerId==='function'?currentPlayerId():null;
    let R=null;
    try{R=JSON.parse(localStorage.getItem('pitchseq-scout-'+id)||'null');}catch(e){R=null;}
    if(!R||!R.tables) R=buildScoutingReport(allGames,ars);
    const V=scoutReportView(allGames,R,ars);
    const P=V.predictability||{};
    cLabel('WHAT THE BATTER HAS LEARNED');
    const wrap=document.createElement('div'); // full width, like the rest of CAREER (Dec 1)
    if(PR) wrap.setAttribute('data-sc-page','1');
    careerTab.appendChild(wrap);
    const box=document.createElement('div');
    wrap.appendChild(box);
    const overall=V.overall.filter(function(t){return t.edge>=VIEW_MIN_EDGE;});
    let h='<div style="background:#fff8f0;border:2px solid #92400e;border-radius:8px;padding:12px;'
      +'margin-bottom:10px;'+(V.enough?'':'opacity:0.55;')+'">'
      +'<div style="font-family:\'Bebas Neue\',sans-serif;font-size:16px;color:#92400e;'
      +'letter-spacing:2px;margin-bottom:6px;">HOW READABLE YOU ARE</div>'
      +'<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;">';
    [['PITCH TYPE READ',P.type,'from your mix: '+scPct(Math.max(0,P.fromMixType||0))],
     ['LOCATION READ',P.loc,'from your mix: '+scPct(Math.max(0,P.fromMixLoc||0))],
     ['REPORT TRUST',V.trust,V.games+' games']].forEach(function(b){
      h+='<div><div style="font-family:\'Bebas Neue\',sans-serif;font-size:26px;color:#92400e;">'
        +scPct(Math.max(0,b[1]||0))+'</div><div style="font-size:8px;color:#92400e;font-weight:700;'
        +'letter-spacing:1px;">'+b[0]+'</div><div style="font-size:8px;color:#64748b;">'+b[2]
        +'</div></div>';
    });
    h+='</div><div style="font-size:10px;color:#0c4a6e;font-weight:700;line-height:1.5;'
      +'margin-top:8px;">'
      +(V.enough?scTakeaway(V,overall):'Not enough data yet. The report needs about '
        +Math.round(VIEW_ENOUGH_TRUST*SCOUT_TRUST_PITCHES)+' pitches to be trusted.')
      +'</div></div>';
    if(V.enough){
      h+=scSub('YOUR OVERALL HABITS');
      h+=overall.length?overall.map(function(t){return scTellRow(t,false);}).join('')
        :'<div style="font-size:9px;color:#166534;font-weight:700;">'
          +'✓ No overall habit stands out: '
          +'your mix is hard to read.</div>';
      h+=scSub('COUNTS THAT GIVE YOU AWAY');
      h+=V.tells.length?V.tells.map(function(t){return scTellRow(t,true);}).join('')
        :'<div style="font-size:9px;color:#0c4a6e;">None right now. No count is more predictable '
          +'than your overall habits.</div>';
      h+='<div style="font-size:8px;color:#64748b;margin-top:2px;">A count shows up when it is '
        +Math.round(100*VIEW_MIN_LIFT)+'+ points above your overall habit, with '+VIEW_MIN_PITCHES
        +'+ pitches across '+VIEW_MIN_GAMES+'+ games. Runs are counted from '+V.runGames
        +' games with pitch-by-pitch detail.</div>';
    }
    const G=scGameRows(V,allGames);
    // boxes first (the takeaway), then one dark panel with both charts (Rafael, Dec 1)
    h+=scSub('GAME BY GAME: DID BEING READABLE COST YOU?')+scBoxes(V.overTime,G)
      +'<div style="background:#0f172a;border-radius:10px;padding:12px;margin-top:10px;">'
      +'<div data-sc-mode style="display:flex;gap:6px;margin-bottom:10px;"></div>'
      +'<div data-sc-chart></div></div>'
      +'<div style="font-size:11px;color:#0c4a6e;line-height:1.6;margin-top:6px;">'
      +'<b>How to read it:</b> when the green line and the yellow line climb together, the '
      +'batter read you and made you pay. When both drop, mixing it up worked.</div>'
      +'<div style="font-size:11px;color:#0c4a6e;line-height:1.5;margin-top:4px;">'
      +scChartNote(V.overTime)+'</div>';
    box.innerHTML=h;
    if(PR){ // PDF: both charts, one after the other, at the page's width
      const cw=Math.max(260,(opt.width||700)-24);
      box.querySelector('[data-sc-mode]').remove();
      const cb=box.querySelector('[data-sc-chart]');
      cb.innerHTML=scChart(V.overTime,G,cw,'type')
        +'<div style="height:6px;"></div>'+scChart(V.overTime,G,cw,'loc');
      const pg2=document.createElement('div');pg2.setAttribute('data-sc-page','2');
      careerTab.appendChild(pg2); // the charts and their notes get their own page
      let el=cb.parentNode;
      while(el){const nx=el.nextSibling;pg2.appendChild(el);el=nx;}
    } else {
    // the chart is drawn at the panel's real width, and again when the width changes
    const chartBox=box.querySelector('[data-sc-chart]');
    const modeBox=box.querySelector('[data-sc-mode]');
    let mode='type';
    const drawChart=function(){const w=chartBox.clientWidth;
      if(w>0) chartBox.innerHTML=scChart(V.overTime,G,w,mode);};
    const drawMode=function(){modeBox.innerHTML=[['type','Pitch type'],['loc','Location']]
      .map(function(m){const on=m[0]===mode;return '<button data-m="'+m[0]+'" style="'
        +'min-height:30px;padding:0 12px;font-size:11px;font-weight:700;border-radius:4px;'
        +'cursor:pointer;'
        +(on?'background:#22c55e;color:#0f172a;border:1px solid #22c55e;'
          :'background:transparent;color:#cbd5e1;border:1px solid #334155;')+'">'+m[1]
        +'</button>';}).join('');};
    modeBox.addEventListener('click',function(e){const b=e.target.closest('button[data-m]');
      if(!b) return;mode=b.dataset.m;drawMode();drawChart();});
    drawMode();
    if(typeof ResizeObserver==='function') new ResizeObserver(drawChart).observe(chartBox);
    else chartBox.innerHTML=scChart(V.overTime,G,300,mode);
    drawChart();
    } // end of the screen chart (part 5f)
    if(!V.enough) return;
    // Heat maps with buttons (Rafael, Nov 25): Both / Where you throw / Where they hit + pitch
    const mapsBox=document.createElement('div');
    if(PR){ // PDF: the heat maps get their own page
      const w2=document.createElement('div');w2.setAttribute('data-sc-page','3');
      careerTab.appendChild(w2);w2.appendChild(mapsBox);
    } else wrap.appendChild(mapsBox);
    let view='both',pk='*';
    const pitches=['*'].concat(Object.keys(V.maps['*']||{}).filter(function(k){return k!=='*';}));
    const btn=function(label,on,val,kind){
      return '<button data-k="'+kind+'" data-v="'+scEsc(val)+'" style="flex:1;min-height:30px;'
        +'font-size:9px;font-weight:700;border-radius:4px;border:1px solid #92400e;'
        +'background:'+(on?'#92400e':'#fff')+';color:'+(on?'#fff':'#92400e')+';">'
        +scEsc(label)+'</button>';
    };
    const draw=function(){
      mapsBox.innerHTML=scSub('WHERE YOU THROW · WHERE THEY HIT')
        +(PR?'<div style="font-size:11px;color:#475569;margin-bottom:6px;">All pitches.</div>'
        :'<div style="display:flex;gap:4px;margin-bottom:4px;">'
        +btn('Both',view==='both','both','view')
        +btn('Where you throw',view==='throw','throw','view')
        +btn('Where they hit',view==='hit','hit','view')+'</div>'
        +'<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px;">'
        +pitches.map(function(p){return btn(p==='*'?'All':p,pk===p,p,'pk');}).join('')+'</div>')
        +(PR?scMaps(V,view,pk).replace('repeat(auto-fill,minmax(min(210px,46%),1fr))',
          'repeat(4,1fr)'):scMaps(V,view,pk))
        +'<div style="font-size:11px;color:#475569;margin-top:6px;line-height:1.5;">'
        +'Catcher\'s view, inner zone. Green: where you throw (brighter = more). '
        +'White dots: spots where they hit you more than usual in that count (5+ pitches; '
        +'bigger = more hits). Dashed: under 20 pitches. ★ a count that gives you away.</div>';
    };
    mapsBox.addEventListener('click',function(e){
      const b=e.target.closest('button[data-k]');if(!b) return;
      if(b.dataset.k==='view') view=b.dataset.v; else pk=b.dataset.v;
      draw();
    });
    draw();
    // Patterns only you see, speed, coaching
    const rest=document.createElement('div');
    wrap.appendChild(rest); // on the PDF this lands on the first page, after the boxes
    let r=scSub('PATTERNS ONLY YOU SEE')
      +'<div style="font-size:8px;color:#64748b;margin-bottom:4px;">'
      +'Where your next pitch goes after '
      +'the last ones. The batter doesn\'t use these; they\'re for you.</div>';
    const seq=(R.habits||[]).filter(function(x){return /^after /.test(x.what)&&
      /(up|down|middle)/.test(x.what)&&!/side/.test(x.what);});
    if(V.ordered<10) r+='<div style="font-size:9px;color:#0c4a6e;">Not enough pitch-by-pitch games '
      +'yet ('+V.ordered+' of '+V.games+'). Newer games record every pitch in order, '
      +'so this fills in '
      +'as you play.</div>';
    else if(!seq.length) r+='<div style="font-size:9px;color:#166534;font-weight:700;">✓ No '
      +'location pattern from pitch to pitch.</div>';
    else seq.slice(0,4).forEach(function(x){
      r+='<div style="font-size:9px;color:#0c4a6e;padding:4px 6px;margin-bottom:3px;'
        +'background:#f0f9ff;border-radius:4px;">'+scEsc(x.what.replace(/\bup\b/g,'high')
        .replace(/\bdown\b/g,'low'))+' ('+scPct(x.p)+')</div>';});
    const sp=Object.keys(V.speeds).sort(function(a,b){return V.speeds[b].avg-V.speeds[a].avg;});
    if(sp.length){
      r+=scSub('SPEED')+'<div style="display:flex;gap:4px;flex-wrap:wrap;">'
        +sp.map(function(k){return '<div style="flex:1;min-width:48px;background:#f0f9ff;'
          +'border:1px solid #7dd3fc;border-radius:4px;padding:4px;text-align:center;">'
          +'<div style="font-family:\'Bebas Neue\',sans-serif;font-size:18px;color:#0c4a6e;">'
          +V.speeds[k].avg.toFixed(1)+'</div><div style="font-size:8px;color:#0c4a6e;'
          +'font-weight:700;">'+scEsc(k)+'</div></div>';}).join('')+'</div>';
      if(sp.length>1) r+='<div style="font-size:9px;color:#0c4a6e;margin-top:4px;">Fastest to '
        +'slowest: <b>'+(V.speeds[sp[0]].avg-V.speeds[sp[sp.length-1]].avg).toFixed(1)
        +' mph</b> apart ('+scEsc(sp[0])+' vs '+scEsc(sp[sp.length-1])+').</div>';
    }
    const recs=[];
    overall.forEach(function(t){
      if(t.kind==='height') recs.push(scPct(t.share)+' of your pitches are '+scHeightWord(t.value)
        +'. Mix in more '+['high','middle','low'].filter(function(w){
          return w!==scHeightWord(t.value).replace('in the ','');}).join(' and ')
        +' pitches so he can\'t sit '+scHeightWord(t.value)+'.');
      if(t.kind==='type'){const others=sp.filter(function(k){return k!==t.value;});
        recs.push(scPct(t.share)+' of your pitches are '+t.value+'. Use your '
          +(others.length?others.join(', '):'other pitches')+' more, in every count.');}
      if(t.kind==='side') recs.push('Most of your pitches go to the same part of the plate. Use '
        +'the whole width of the zone.');
    });
    V.tells.filter(function(t){return t.counts;}).slice(0,2).forEach(function(t){
      recs.push((t.kind==='sequence'?'After a '+t.key:'On '+t.key)+', change it up: right now '
        +scPhrase(t).replace(/<[^>]+>/g,'')+'.');
    });
    if(!recs.length) recs.push('Good variety overall. Keep mixing your pitches and spots.');
    r+=scSub('COACHING')+recs.map(function(x){return '<div style="font-size:9px;color:#0c4a6e;'
      +'font-weight:600;margin-bottom:5px;padding:4px 6px;border-left:3px solid #0c4a6e;'
      +'background:#f0f9ff;line-height:1.5;">→ '+x+'</div>';}).join('');
    rest.innerHTML=r;
  }catch(e){console.warn('Scouting report section not drawn:',e);}
}
// ── ML part 5e: BUNDLES "TRENDS & EVOLUTION" from trendsView (ml.js) ──
// Read-only. Last N games vs the N before; helped / hurt only beyond normal swings (Nov 27).
const TRENDS_OLD=false; // the old trends section stays in the code until the old ML is removed
let TR_SELECTED_N=5; // part 5f: the window shown on screen, for the PDF
const TR_PARTS={
  count:{name:'Count variety',def:'How mixed your pitch types are in 0-0, 0-2, 1-0 and 3-2 '
    +'(out of 25). Higher = harder to guess what comes in those counts.'},
  zone:{name:'Zone coverage',def:'How many of the 9 boxes you use more than 5% of the time '
    +'(out of 25). Higher = more of the zone in play.'},
  seq:{name:'Sequence variety',def:'How often your most common two-pitch order shows up '
    +'(out of 25). Higher = your orders are harder to predict.'},
  speed:{name:'Speed variation',def:'How much your speeds spread (out of 25). '
    +'Higher = harder to time.'}};
function trWhat(k,b,n){
  if(k==='count') return ['0-0','0-2','1-0','3-2'].map(function(c){
    const x=b.tops[c]||{},y=n.tops[c]||{};
    const f=function(t){return t.pk?scEsc(t.pk)+' '+t.pct+'%':'—';};
    return c+': '+f(x)+' → '+f(y);
  }).join(' · ');
  if(k==='zone') return 'Boxes used: '+b.used+'/9 → '+n.used+'/9';
  if(k==='seq'){const o=function(p){return p.top?scEsc(p.top.replace('->',' then ')):'—';};
    const pc=function(p){return Math.round(100*(p.share||0))+'%';};
    if(b.top&&b.top===n.top) return 'Most common order: '+o(b)+', '+pc(b)+' → '+pc(n);
    return 'Most common order: '+o(b)+(b.top?' '+pc(b):'')+' → '+o(n)+(n.top?' '+pc(n):'');}
  return 'Speed spread: ±'+(b.sd||0).toFixed(1)+' mph → ±'+(n.sd||0).toFixed(1)+' mph';
}
function trNum(v,d){return v===null||v===undefined?'—':v.toFixed(d);}
function trPartRow(p){
  const c=p.verdict==='helped'?'#166534':(p.verdict==='hurt'?'#991b1b':'#475569');
  const bg=p.verdict==='helped'?'#f0fff4':(p.verdict==='hurt'?'#fff1f0':'#f8fafc');
  const d=p.change>0?'+'+p.change:String(p.change);
  const swing=p.unusual?'bigger than its normal swing (±'+p.limit+')'
    :'within its normal swing (±'+p.limit+')';
  return '<div style="padding:8px;border-radius:6px;margin-bottom:6px;background:'+bg+';">'
    +'<div style="font-size:11px;font-weight:700;color:'+c+';">'+TR_PARTS[p.k].name+': '
    +p.before.score+' → '+p.now.score+' ('+d+', '+swing+')</div>'
    +'<div style="font-size:10px;color:#475569;margin-top:2px;">'+TR_PARTS[p.k].def+'</div>'
    +'<div style="font-size:10px;color:#0c4a6e;margin-top:2px;">'+trWhat(p.k,p.before,p.now)
    +'</div>'+(p.unusual&&p.verdict==='none'?'<div style="font-size:10px;color:#92400e;'
      +'margin-top:2px;">This changed more than usual, but hits + runs per inning didn\'t, '
      +'so there\'s no sign yet that it helped or hurt.</div>':'')+'</div>';
}
function trBody(T){
  if(!T.enough) return '<div style="font-size:11px;color:#475569;padding:8px;">Needs '+T.need
    +' games to compare the last '+T.N+' with the '+T.N+' before. You have '+T.games+'.</div>';
  const S=T.swings,dc=T.damageChange;
  const dTxt=trNum(T.before.damage,2)+' → '+trNum(T.now.damage,2)
    +(dc===null?'':' ('+(dc>0?'+':'')+dc.toFixed(2)+', '+(T.damageUnusual?'bigger than':'within')
      +' its normal swing of ±'+S.damage.toFixed(2)+')');
  const aB=T.before.antic,aN=T.now.antic;
  const aTxt=aB===null||aN===null?'— (needs games with at-bat detail in both groups)'
    :Math.round(100*aB)+'% → '+Math.round(100*aN)+'%';
  const nm=function(p){return p?TR_PARTS[p.k].name:null;};
  let h='<div style="background:#fff8f0;border:2px solid #92400e;border-radius:8px;padding:12px;'
    +'margin-bottom:10px;"><div style="font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
    +'color:#92400e;letter-spacing:2px;margin-bottom:6px;">THE TAKEAWAY</div>'
    +'<div style="font-size:11px;color:#0c4a6e;line-height:1.7;">'
    +'<b>Best change:</b> '+(nm(T.best)||'none clear yet')+'<br>'
    +'<b>Change that hurt most:</b> '+(nm(T.worst)||'none clear yet')+'<br>'
    +'<b>Hits + runs per inning:</b> '+dTxt+'<br>'
    +'<b>Batter anticipation:</b> '+aTxt+'</div>';
  if(!T.damageUnusual) h+='<div style="font-size:10px;color:#475569;margin-top:6px;">'
    +'Hits + runs per inning stayed within normal swings, so no change can be called helped '
    +'or hurt yet.</div>';
  h+='</div>';
  [['helped','✓ HELPED','#166534'],['hurt','✗ HURT','#991b1b'],
   ['none','· NO CLEAR EFFECT','#475569']].forEach(function(g){
    const ps=T.parts.filter(function(p){return p.verdict===g[0];});
    if(!ps.length) return;
    h+=scSub('<span style="color:'+g[2]+';">'+g[1]+'</span>')+ps.map(trPartRow).join('');
  });
  const sc=function(w){return T.parts.reduce(function(s,p){return s+w[p.k].score;},0);};
  h+='<div style="font-size:10px;color:#475569;line-height:1.6;margin-top:8px;">'
    +'These changes happened at the same time as the results; that doesn\'t prove one caused '
    +'the other. A change is called helped or hurt only if it is bigger than normal '
    +'game-to-game swings AND hits + runs per inning also moved more than normal (down = '
    +'helped, up = hurt). Normal swings: '+(T.ownSwings?'measured from your own games.'
      :'starting values (your own are measured once you have '+(4*T.N)+' games).')
    +' Pattern score: '+sc(T.before)+' → '+sc(T.now)+' (out of 100).</div>';
  return h;
}
function renderTrends(bundlesTab,allGames){
  try{
    if(typeof trendsView!=='function') return;
    const wrap=document.createElement('div');
    bundlesTab.appendChild(wrap);
    let N=5;
    const draw=function(){
      TR_SELECTED_N=N;
      const T=trendsView(allGames,N);
      let h='<div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;'
        +'flex-wrap:wrap;"><span style="font-size:10px;color:#475569;">Last</span>';
      [3,5,10].forEach(function(n){
        h+='<button data-n="'+n+'" style="padding:4px 10px;font-size:11px;border-radius:4px;'
          +'cursor:pointer;border:1px solid #0c4a6e;'+(n===N?'background:#0c4a6e;color:#fff;'
            :'background:#fff;color:#0c4a6e;')+'">'+n+' games</button>';
      });
      h+='<span style="font-size:10px;color:#475569;">vs the same number before</span></div>';
      wrap.innerHTML=h+trBody(T);
      wrap.querySelectorAll('button[data-n]').forEach(function(b){
        b.onclick=function(){N=Number(b.getAttribute('data-n'));draw();};});
    };
    draw();
  }catch(e){console.warn('Trends section not drawn:',e);}
}
// ── ML part 5f: what the PDF export needs from the new reports ──
// Trends for 3, 5 and 10 games (HTML), and the window selected on screen.
function trendsForExport(games){
  try{
    if(typeof trendsView!=='function') return null;
    const html={};
    [3,5,10].forEach(function(n){html[n]=trBody(trendsView(games,n));});
    return {N:TR_SELECTED_N,html:html};
  }catch(e){console.warn('Trends for the PDF not built:',e);return null;}
}
// The CAREER scouting section drawn off screen in its PDF form, as up to three pages of HTML.
function scoutCareerForExport(games){
  const box=document.createElement('div');
  try{
    box.style.cssText='position:absolute;left:-10000px;top:0;width:700px;';
    document.body.appendChild(box);
    const lab=function(t){const d=document.createElement('div');d.className='section-label';
      d.textContent=t;box.appendChild(d);};
    renderScoutCareer(box,games,lab,{print:true,width:700});
    const pages=[1,2,3].map(function(n){const d=box.querySelector('[data-sc-page="'+n+'"]');
      return d?d.innerHTML:null;}).filter(function(h){return h;});
    return pages.length?{pages:pages}:null;
  }catch(e){console.warn('Scouting report for the PDF not built:',e);return null;}
  finally{if(box.parentNode) box.parentNode.removeChild(box);}
}
// ── Pitcher report card (pitcher-card-design.md, step 2, Dec 8) ──
// One card at the end of every saved game, before the full report: grades against his own
// games (and, until he has 20, a typical pitcher at his level), three heat maps, what the
// batters learned, and buttons into the full report. Read-only: nothing is saved yet.
const CARD_LEVELS=['rec10','rec12','club10','club12','comp13','hsjv','hsvar','college','pro'];
const CARD_POOL=20;      // his own last 20 games (design section 4)
const CARD_MIN_BEST=5;   // personal bests from game 5
const CARD_CUTS=[[0.75,'A'],[0.45,'B'],[0.15,'C']]; // today beats 75% / 45% / 15% of the pool
const CARD_PTS={A:4,B:3,C:2,D:1};
const CARD_GPA=[[3.7,'A'],[3.35,'A−'],[3.0,'B+'],[2.7,'B'],[2.35,'B−'],[2.0,'C+'],
  [1.7,'C'],[1.35,'C−'],[1.15,'D+']];
const CARD_SUBJ=[
  {k:'results',name:'Results',kind:'res',lower:true},
  {k:'finishing',name:'Finishing',kind:'res',lower:false},
  {k:'readable',name:'Hard to read',kind:'proc',lower:true},
  {k:'mixing',name:'Mixing',kind:'proc',lower:false}];
// Where each pitch type is safe (moved here from COUNTER, unchanged).
const CARD_SAFE_ZONES={
  '4FB':['TL','TM','TR','ML','MM','MR','BL','BM','BR','TOP-EDG','BOT-EDG','LFT-EDG','RGT-EDG'],
  '2FB':['ML','MM','MR','BL','BM','BR','BOT-EDG'],
  'SK': ['ML','MM','MR','BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'CT': ['TL','TM','TR','ML','MM','MR','LFT-EDG','RGT-EDG'],
  'FK': ['BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'SL': ['ML','MM','MR','BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'CB': ['ML','MM','MR','BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'SWP':['ML','MM','MR','BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'SLV':['ML','MM','MR','BL','BM','BR','BOT-EDG'],
  'KC': ['BL','BM','BR','BOT-EDG'],
  'CH': ['ML','MM','MR','BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'SCR':['ML','MM','MR','BL','BM','BR'],
  'EPH':['TL','TM','TR','ML','MM','MR','BL','BM','BR'],
  'SP': ['BL','BM','BR','BOT-EDG','CLO-L','CLO-M','CLO-R'],
  'KN': ['TL','TM','TR','ML','MM','MR','BL','BM','BR']
};
function cardRefFor(level){
  if(typeof CARD_REFERENCE==='undefined') return null;
  if(CARD_REFERENCE[level]) return {lvl:level,t:CARD_REFERENCE[level]};
  const i=CARD_LEVELS.indexOf(level);let best=null,bd=99;
  Object.keys(CARD_REFERENCE).forEach(function(k){
    const j=CARD_LEVELS.indexOf(k),d=(i<0||j<0)?50:Math.abs(i-j);if(d<bd){bd=d;best=k;}});
  return best?{lvl:best,t:CARD_REFERENCE[best]}:null;
}
// Share of a list that today beats (ties count half).
function cardBeats(list,v,lower){
  if(!list||!list.length) return null;
  let w=0;list.forEach(function(x){if(x===v) w+=0.5;else if(lower?x>v:x<v) w+=1;});
  return w/list.length;
}
function cardLetter(p){
  for(let i=0;i<CARD_CUTS.length;i++) if(p>=CARD_CUTS[i][0]) return CARD_CUTS[i][1];
  return 'D';}
function cardGpaLetter(x){
  for(let i=0;i<CARD_GPA.length;i++) if(x>=CARD_GPA[i][0]) return CARD_GPA[i][1];
  return 'D';}
// Thin = too little to grade fully (Dec 8): shown faded, half weight in the overall.
function cardThin(k,r){return (k==='finishing'&&r.n<5)||(k==='results'&&r.n<1)
  ||(k==='mixing'&&r.n<30);}
// A perfect value is always an A (Dec 8): every 2-strike at-bat finished, or no hits or runs.
function cardPerfect(k,r){return (k==='finishing'&&r.v>=1)||(k==='results'&&r.v<=0);}
// Like with like (Dec 8): games of 2+ innings are compared with his other games of 2+ innings,
// shorter games with shorter games.
function cardLong(g){return (g.innings||0)>=2;}
// Every game graded in order, each against the games before it (design section 4).
function cardGradeAll(games,level,ars){
  const ref=cardRefFor(level);
  const vals=games.map(function(g,i){
    return {results:cardResults(g),finishing:cardFinishing(g),mixing:cardMixing(g),
      readable:cardReadable(g,games.slice(Math.max(0,i-SCOUT_MAX_GAMES),i),ars)};});
  return games.map(function(g,i){
    const sub={};
    CARD_SUBJ.forEach(function(s){
      const r=vals[i][s.k];if(!r){sub[s.k]=null;return;}
      const own=[],long=cardLong(games[i]);
      for(let j=i-1;j>=0&&own.length<CARD_POOL;j--){const o=vals[j][s.k];
        if(o&&cardLong(games[j])===long) own.push(o.v);}
      const pOwn=cardBeats(own,r.v,s.lower),pRef=ref?cardBeats(ref.t[s.k],r.v,s.lower):null;
      if(pOwn===null&&pRef===null){sub[s.k]=null;return;}
      const w=own.length/CARD_POOL;
      const p=cardPerfect(s.k,r)?1:(pRef===null?pOwn:(pOwn===null?pRef:w*pOwn+(1-w)*pRef));
      sub[s.k]={v:r.v,n:r.n,p:p,letter:cardLetter(p),thin:cardThin(s.k,r)};
    });
    const grp=function(kind){let t=0,w=0;CARD_SUBJ.filter(function(x){return x.kind===kind;})
      .forEach(function(x){const o=sub[x.k];if(!o) return;const ww=o.thin?0.5:1;
        t+=ww*CARD_PTS[o.letter];w+=ww;});return w?t/w:null;};
    const a=grp('proc'),b=grp('res'),gpa=a===null?b:(b===null?a:(a+b)/2);
    const same=games.slice(0,i).filter(function(x){return cardLong(x)===cardLong(g);}).length;
    return {sub:sub,gpa:gpa,overall:gpa===null?null:cardGpaLetter(gpa),
      own:Math.min(CARD_POOL,same),ref:ref?ref.lvl:null};
  });
}
// One line of personal bests for the last game (design section 5), or null.
function cardBest(G,hwRun){
  const i=G.length-1,t=G[i];
  if(i+1<CARD_MIN_BEST||!t||t.gpa===null) return null;
  const prev=G.slice(0,i);
  if(prev.every(function(x){return x.gpa===null||x.gpa<t.gpa;})) return 'Best overall grade yet!';
  let run=0;for(let j=i;j>=0&&G[j].gpa!==null&&G[j].gpa>=2.7;j--) run++;
  if(run>=3) return run+' games in a row B or better';
  if(hwRun>=3) return 'Homework done '+hwRun+' games in a row'; // step 3
  const rank=function(l){return l?CARD_PTS[l]:0;};
  for(let k=0;k<CARD_SUBJ.length;k++){
    const s=CARD_SUBJ[k],o=t.sub[s.k];if(!o) continue;
    if(prev.every(function(x){return !x.sub[s.k]||rank(x.sub[s.k].letter)<rank(o.letter);}))
      return 'Best '+s.name+' grade yet!';
  }
  return null;
}
// "The batters learned" (design section 6): a habit from the scouting report that he did again
// today and that has cost him hits or runs; the costliest one. Null when none qualifies.
function cardPattern(games,ars,skip){
  const today=games[games.length-1];
  let R=null;
  try{const id=typeof currentPlayerId==='function'?currentPlayerId():null;
    R=JSON.parse(localStorage.getItem('pitchseq-scout-'+id)||'null');}catch(e){R=null;}
  if(!R||!R.tables) R=buildScoutingReport(games,ars);
  const V=scoutReportView(games,R,ars);
  if(!V.enough) return null;
  const cands=V.tells.filter(function(t){return t.counts;})
    .concat(V.overall.filter(function(t){return t.edge>=VIEW_MIN_EDGE;}));
  const inSit=function(t,e){return t.kind==='sequence'?(e.ordered&&e.p1===t.key)
    :(t.key==='*'||e.c===t.key);};
  const valOf=function(t,e){return t.kind==='type'||t.kind==='sequence'?e.pk
    :(t.kind==='height'?scoutHeight(e.zk):scoutSide(e.zk));};
  const topIn=function(t,g){const c={};viewEvents(g).forEach(function(e){if(!inSit(t,e)) return;
    const v=valOf(t,e);if(v) c[v]=(c[v]||0)+e.n;});return viewTop(c);};
  let best=null;
  cands.forEach(function(t){
    if(skip&&skip(t)) return; // step 3: homework skips some habits
    const cost=(t.cost.hits||0)+(t.cost.runs||0);if(!(cost>0)) return;
    let n=0,m=0,h=0;
    viewEvents(today).forEach(function(e){if(!inSit(t,e)) return;n+=e.n;
      if(valOf(t,e)===t.value){m+=e.n;if(CARD_HITS.indexOf(e.out)>=0) h+=e.n;}});
    if(n<2||m/n<t.share) return;
    const spec=t.key!=='*'; // Dec 10: a count (or after-pitch) habit before an all-game one
    if(!best||spec>best.spec||(spec===best.spec&&cost>best.cost))
      best={t:t,cost:cost,hitsToday:h,spec:spec};
  });
  if(!best) return null;
  let row=0;
  for(let j=games.length-1;j>=0&&topIn(best.t,games[j])===best.t.value;j--) row++;
  best.row=row;
  return best;
}
function cardPatternText(b){
  const t=b.t;
  const val=t.kind==='height'?scHeightWord(t.value):(t.kind==='side'?'the same side':t.value);
  const head=t.key==='*'?'most of your pitches are '+val
    :(t.kind==='sequence'?'after '+t.key+' comes '+val:t.key+' = '+val);
  const sub=(b.row>=2?b.row+' games in a row':'again today')
    +(b.hitsToday?' · '+b.hitsToday+' hit'+(b.hitsToday>1?'s':'')+' there today':'');
  return {head:head,sub:sub};
}
// Today's three heat maps (design section 3): outs, hits and runs, and "go here instead".
function cardMaps(games,ars){
  const today=games[games.length-1],outs={},hits={},use={};
  viewEvents(today).forEach(function(e){
    const b=batterNearestBox(e.zk);if(!b) return;
    if(CARD_OUTS.indexOf(e.out)>=0) outs[b]=(outs[b]||0)+e.n;
    if(CARD_HITS.indexOf(e.out)>=0) hits[b]=(hits[b]||0)+e.n+(e.runs||0);
  });
  const inner=['TL','TM','TR','ML','MM','MR','BL','BM','BR'];
  games.forEach(function(g){Object.keys(g.zoneMap||{}).forEach(function(z){
    if(inner.indexOf(z)>=0) use[z]=(use[z]||0)+g.zoneMap[z];});});
  const go={};
  inner.slice().sort(function(a,b){return (use[a]||0)-(use[b]||0);}).slice(0,3)
    .filter(function(z){return ars.some(function(pk){const s=CARD_SAFE_ZONES[pk];
      return !s||s.indexOf(z)>=0;});})
    .forEach(function(z){go[z]=1;});
  return {outs:outs,hits:hits,go:go};
}
function cardMapHtml(title,color,rgb,d,showNums){
  const vals=[];SC_ROWS.forEach(function(r){r.forEach(function(z){vals.push((d||{})[z]||0);});});
  const mx=Math.max.apply(null,vals.concat([0.0001]));
  return '<div style="text-align:center;"><div style="font-size:12px;font-weight:700;color:'+color
    +';margin-bottom:6px;">'+title+'</div><div style="display:inline-grid;'
    +'grid-template-columns:repeat(3,40px);gap:3px;">'+vals.map(function(v){
      return '<div style="height:40px;border-radius:4px;background:'+(v>0?'rgba('+rgb+','
        +Math.max(0.25,v/mx).toFixed(2)+')':'#f1f5f9')+';color:#0f172a;font-size:11px;'
        +'display:flex;align-items:center;justify-content:center;">'
        +(showNums&&v>0?Math.round(v):'')+'</div>';}).join('')+'</div></div>';
}
function cardTile(name,o,note){
  const c=!o?'#94a3b8':({A:'#15803d',B:'#0d9488',C:'#d97706',D:'#dc2626'})[o.letter];
  return '<div style="background:#f8fafc;border-radius:8px;padding:8px 4px;text-align:center;'
    +(o&&o.thin?'opacity:0.55;':'')+'"><div style="font-family:\'Bebas Neue\',sans-serif;'
    +'font-size:28px;color:'+c+';line-height:1.1;">'+(o?o.letter:'—')+'</div>'
    +'<div style="font-size:11px;color:#475569;">'+name+'</div>'
    +(o&&o.thin?'<div style="font-size:10px;color:#92400e;">'+(name==='Mixing'?'few pitches'
      :'few at-bats')+'</div>':'')
    +(!o&&note?'<div style="font-size:10px;color:#64748b;">'+note+'</div>':'')+'</div>';
}
// Shows the card for the last saved game; returns false if it can't (the report then opens).
function showPitcherCard(history,openFull){
  try{
    if(!history||!history.length||typeof cardResults!=='function') return false;
    const prof=typeof getProfile==='function'?getProfile():null;
    const ars=prof&&Array.isArray(prof.arsenal)?prof.arsenal:[];
    const level=prof&&prof.ageGroup||'rec12';
    const g=history[history.length-1];
    const games=history.filter(scoutHasData).filter(function(x){return x===g||cardNotTest(x);})
      .sort(function(a,b){return (a.date||0)-(b.date||0);}).slice(-SCOUT_MAX_GAMES);
    if(!games.length||games[games.length-1]!==g) return false;
    if(!cardNotTest(g)) return cardTestCard(games,history.length,openFull); // step 4
    const G=cardGradeAll(games,level,ars),T=G[G.length-1],C=g.card||null; // C: saved (step 3)
    games.forEach(function(x,i){if(x.card&&typeof x.card.gpa==='number') G[i].gpa=x.card.gpa;});
    let hwRun=0;
    if(C&&C.hwGrade==='A') for(let j=games.length-1;j>=0;j--){
      const h=games[j].card?games[j].card.hwGrade:'D';if(h==='D') break;if(h==='A') hwRun++;}
    const best=cardBest(G,hwRun),ovr=C?C.overall:T.overall;
    const pat=C?null:cardPattern(games,ars),M=cardMaps(games,ars),n=history.length;
    const pt=C?C.pat:(pat?cardPatternText(pat):null);
    const S=function(k){return T.sub[k];};
    const oc=({A:['#15803d','#f0fdf4'],B:['#0d9488','#f0fdfa'],C:['#d97706','#fffbeb'],
      D:['#dc2626','#fef2f2']})[(ovr||'C').charAt(0)];
    let h='<div style="max-width:560px;margin:0 auto;padding:20px 16px;">'
      +'<div style="display:flex;justify-content:space-between;align-items:center;'
      +'margin-bottom:12px;"><div><div style="font-family:\'Bebas Neue\',sans-serif;'
      +'font-size:24px;letter-spacing:2px;color:#0c4a6e;">YOUR PITCHER REPORT CARD</div>'
      +'<div style="font-size:11px;color:#475569;">Game '+n+' · '+(g.innings||0)+' inn · '
      +(g.strikeouts||0)+' K · '+(g.hits||0)+' H · '+(g.runsAllowed||0)+' R</div></div>'
      +'<div style="text-align:center;background:'+oc[1]+';border-radius:10px;padding:4px 14px;">'
      +'<div style="font-family:\'Bebas Neue\',sans-serif;font-size:40px;color:'+oc[0]+';'
      +'line-height:1.1;">'+(ovr||'—')+'</div><div style="font-size:10px;color:'+oc[0]+';">'
      +'overall</div></div></div>'
      +'<div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;">'
      +cardTile('Results',S('results'))+cardTile('Finishing',S('finishing'))
      +cardTile('Hard to read',S('readable'),'unlocks at game 3')+cardTile('Mixing',S('mixing'))
      +cardTile('Homework',C&&C.hwGrade?{letter:C.hwGrade}:null,
        C&&C.check&&C.check.status==='nochance'?'no chance':'not graded today')+'</div>';
    if(best) h+='<div style="font-size:12px;color:#15803d;margin-top:6px;">★ '+scEsc(best)
      +'</div>';
    if(C&&C.check){const k=({met:['#166534','#f0fdf4','#15803d'],missed:['#991b1b','#fef2f2',
      '#dc2626'],nochance:['#475569','#f1f5f9','#94a3b8']})[C.check.status];
      h+='<div style="border-left:4px solid '+k[2]+';background:'+k[1]+';padding:8px 12px;'
        +'margin-top:8px;font-size:13px;color:'+k[0]+';">Last game\'s homework: '
        +scEsc(C.prevHw||'')+'<div style="font-size:12px;">'+scEsc(C.check.text)+'</div></div>';
    }
    if(T.own<CARD_POOL){
      const f=Math.round(T.own/CARD_POOL*10);
      h+='<div style="font-size:11px;color:#475569;margin-top:8px;">Graded against: typical '
        +scEsc(T.ref||level)+' pitcher → you <span style="letter-spacing:1px;color:#0c4a6e;">'
        +'▓'.repeat(f)+'░'.repeat(10-f)+'</span> '+T.own+' of '+CARD_POOL+' games</div>'
        +'<div style="font-size:11px;color:#64748b;margin-top:2px;">Early grades: one very good '
        +'or very bad game can move them a lot. They settle as you play more games.</div>';
    }
    h+='<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;'
      +'margin:16px 0;">'+cardMapHtml('Where you got outs','#15803d','34,197,94',M.outs,true)
      +cardMapHtml('Where they hit you','#dc2626','239,68,68',M.hits,true)
      +cardMapHtml('Go here instead','#2563eb','59,130,246',M.go,false)+'</div>';
    if(pt){const p=pt;
      h+='<div style="border-left:4px solid #dc2626;background:#fef2f2;padding:8px 12px;'
        +'margin-bottom:10px;"><div style="font-size:13px;font-weight:700;color:#991b1b;">'
        +'The batters learned: '+scEsc(p.head)+'</div><div style="font-size:12px;color:#991b1b;">'
        +scEsc(p.sub)+'</div></div>';
    } else h+='<div style="border-left:4px solid #15803d;background:#f0fdf4;padding:8px 12px;'
      +'margin-bottom:10px;font-size:13px;font-weight:700;color:#166534;">No habit the batters '
      +'can sit on today. Keep mixing.</div>';
    if(C&&C.hw){const none=C.hw.kind==='none';
      h+='<div style="border-left:4px solid '+(none?'#15803d;background:#f0fdf4;color:#166534'
        :'#2563eb;background:#eff6ff;color:#1e40af')+';padding:8px 12px;margin-bottom:10px;'
        +'font-size:13px;">'+(none?'<b>No homework.</b> Keep doing what you did.'
        :'<b>Homework for next game:</b> '+scEsc(C.hw.text))+'</div>';
    }
    h+='<div style="font-size:11px;color:#475569;margin:12px 0 6px;">Want to see why?</div>'
      +'<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">'
      +[['CAREER','Heat maps by count · CAREER'],['BATTER','What the batter expected · BATTER'],
        ['BUNDLES','Am I improving? · BUNDLES'],['COUNTER','Go here instead · COUNTER']]
        .map(function(b){return '<button data-tab="'+b[0]+'" style="padding:6px 10px;'
          +'border:1px solid #0c4a6e;background:#fff;color:#0c4a6e;border-radius:6px;'
          +'font-size:11px;cursor:pointer;">'+b[1]+'</button>';}).join('')+'</div>'
      +'<button data-tab="" style="width:100%;padding:10px;border:none;border-radius:6px;'
      +'background:#0c4a6e;color:#fff;font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
      +'letter-spacing:2px;cursor:pointer;">SEE FULL REPORT</button></div>';
    const ov=document.createElement('div');
    ov.id='pitcher-card-overlay';
    ov.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;z-index:10000;'
      +'background:#ffffff;overflow-y:auto;font-family:\'DM Mono\',monospace;';
    ov.innerHTML=h;
    ov.querySelectorAll('button[data-tab]').forEach(function(b){
      b.onclick=function(){ov.remove();openFull(b.getAttribute('data-tab')||null);};});
    document.body.appendChild(ov);
    return true;
  }catch(e){console.warn('Pitcher card not shown:',e);return false;}
}
// ── Pitcher card step 3: homework (pitcher-card-design.md section 7, Dec 9) ──
// One homework per game, made from what the batters learned or the weakest subject. It is a
// standard for the whole next game: mix it, not every time and not never (25-50% of his
// chances, at least once; blue boxes 20%+), graded only with 3+ chances.
const CARD_HW_LOW=0.25,CARD_HW_HIGH=0.5,CARD_HW_BLUE=0.2,CARD_HW_MIN=3;
const CARD_HW_NO_TYPE=['3-0','3-1','2-0']; // a fastball for a strike is often right there
// The homework for today's game: {kind,key,value,boxes,text}. Kinds: height, type, sequence
// (from the habit), blue, finish (from a subject at D), none.
function cardHomework(pat,T,M){
  const t=pat&&pat.t,boxes=Object.keys(M&&M.go||{});
  const mk=function(kind,key,value,bx){const hw={kind:kind,key:key===undefined?null:key,
    value:value===undefined?null:value,boxes:bx||[]};
    if(kind==='blue'&&!hw.boxes.length) hw.kind='none';
    hw.text=cardHwText(hw);return hw;};
  if(t){
    if(t.kind==='height'||t.kind==='type'||t.kind==='sequence') return mk(t.kind,t.key,t.value);
    return mk('blue',null,null,boxes);
  }
  let low=null;
  ['finishing','mixing','readable'].forEach(function(k){const o=T&&T.sub[k];
    if(o&&o.letter==='D'&&(!low||o.p<low.p)) low={k:k,p:o.p};});
  if(!low) return mk('none');
  return low.k==='finishing'?mk('finish'):mk('blue',null,null,boxes);
}
function cardHwWord(v){return v==='up'?'high':(v==='down'?'low':'middle');}
function cardHwText(hw){
  const c=hw.key,w=cardHwWord(hw.value),all=c==='*';
  if(hw.kind==='height') return all?'Mix your '+w+' pitches: about every other pitch, not '+w
    :'On '+c+', mix '+w+' with other heights: about every other '+c+', not '+w;
  if(hw.kind==='type') return all?'Mix your '+hw.value+': about every other pitch, something else'
    :'On '+c+', mix your '+hw.value+': about every other '+c+', something else';
  if(hw.kind==='sequence') return 'After '+c+', mix it: about every other time, something'
    +' other than '+hw.value;
  if(hw.kind==='blue') return 'Every 5th pitch or so, throw in a blue box';
  if(hw.kind==='finish') return 'With 2 strikes, change pitch type from your last 2-strike pitch';
  return 'No homework. Keep doing what you did.';
}
// Checks a homework against one game: {status:'met'|'missed'|'nochance', n, m, text}, or null
// when there was no homework to check.
function cardHomeworkCheck(hw,g){
  if(!hw||!hw.kind||hw.kind==='none') return null;
  const ev=viewEvents(g);let n=0,m=0;const types={};
  ev.forEach(function(e){
    if(hw.kind==='finish'){if(String(e.c).slice(-1)!=='2') return;
      n+=e.n;types[e.pk]=(types[e.pk]||0)+e.n;return;}
    if(hw.kind==='blue'){if(!e.zk) return;n+=e.n;if(hw.boxes.indexOf(e.zk)>=0) m+=e.n;return;}
    const inSit=hw.kind==='sequence'?(e.ordered&&e.p1===hw.key):(hw.key==='*'||e.c===hw.key);
    if(!inSit) return;
    const v=hw.kind==='height'?scoutHeight(e.zk):e.pk;
    n+=e.n;if(v===hw.value) m+=e.n;
  });
  let status;
  if(n<CARD_HW_MIN) status='nochance';
  else if(hw.kind==='finish'){const top=Math.max.apply(null,Object.keys(types)
    .map(function(k){return types[k];}));m=top;
    status=top/n<=CARD_HW_HIGH&&Object.keys(types).length>=2?'met':'missed';}
  else if(hw.kind==='blue') status=m/n>=CARD_HW_BLUE?'met':'missed';
  else status=m>=1&&m/n>=CARD_HW_LOW&&m/n<=CARD_HW_HIGH?'met':'missed';
  const r={status:status,n:n,m:m};
  r.text=cardHwCheckText(hw,r,types);
  return r;
}
function cardHwCheckText(hw,r,types){
  const pct=function(a,b){return Math.round(100*a/b)+'%';};
  const sit=hw.kind==='finish'?'2-strike pitches':(hw.kind==='blue'||hw.key==='*'?'pitches'
    :(hw.kind==='sequence'?'pitches after a '+hw.key:'pitches on '+hw.key));
  if(r.status==='nochance') return (r.n?'Only '+r.n+' '+(r.n===1?sit.replace('pitches',
    'pitch'):sit):'No '+sit)+' today, so it isn\'t graded';
  const head=r.status==='met'?'Done · ':'Not done · ';
  if(hw.kind==='blue') return head+r.m+' of '+r.n+' pitches in a blue box ('+pct(r.m,r.n)+')';
  if(hw.kind==='finish'){const k=Object.keys(types).length;
    return head+'your top 2-strike pitch was '+r.m+' of '+r.n+' ('+pct(r.m,r.n)+'), '
      +k+' pitch type'+(k>1?'s':'');}
  const what=hw.kind==='height'?cardHwWord(hw.value):hw.value;
  if(!r.m) return head+'no '+what+' '+sit+'. Batters can read \'never\' too.';
  return head+r.m+' of '+r.n+' '+sit+(r.m===1?' was ':' were ')+what+' ('+pct(r.m,r.n)+')';
}
// Everything the card needs for the last game of the history, saved with the game as 'card'
// (design section 9): grades with homework, the homework check, the pattern and new homework.
// The history must end with today's game. Returns null if it can't be worked out.
function cardForGame(history,level,ars){
  const g=history[history.length-1];
  const games=history.filter(scoutHasData).filter(cardNotTest).slice() // step 4: no test games
    .sort(function(a,b){return (a.date||0)-(b.date||0);}).slice(-SCOUT_MAX_GAMES);
  if(!games.length||games[games.length-1]!==g) return null;
  const G=cardGradeAll(games,level,ars),T=G[G.length-1],M=cardMaps(games,ars);
  const prev=games.length>1?games[games.length-2]:null;
  const check=prev&&prev.card&&prev.card.hw?cardHomeworkCheck(prev.card.hw,g):null;
  const hwGrade=check&&check.status!=='nochance'?(check.status==='met'?'A':'D'):null;
  const pat=cardPattern(games,ars);
  const skip=function(t){return t.kind==='type'&&CARD_HW_NO_TYPE.indexOf(t.key)>=0;};
  const hwPat=pat&&skip(pat.t)?cardPattern(games,ars,skip):pat;
  const sub={};
  CARD_SUBJ.forEach(function(s){const o=T.sub[s.k];
    sub[s.k]=o?{letter:o.letter,p:o.p,v:o.v,n:o.n,thin:!!o.thin}:null;});
  const grp=function(kind,extra){let t=0,w=0;CARD_SUBJ.forEach(function(x){
    const o=sub[x.k];if(x.kind!==kind||!o) return;const ww=o.thin?0.5:1;
    t+=ww*CARD_PTS[o.letter];w+=ww;});
    if(extra){t+=CARD_PTS[extra];w+=1;}return w?t/w:null;};
  const a=grp('proc',hwGrade),b=grp('res',null),gpa=a===null?b:(b===null?a:(a+b)/2);
  const pt=pat?cardPatternText(pat):null;
  return {v:1,overall:gpa===null?null:cardGpaLetter(gpa),gpa:gpa,sub:sub,hwGrade:hwGrade,
    check:check?{status:check.status,n:check.n,m:check.m,text:check.text}:null,
    prevHw:check?prev.card.hw.text:null,hw:cardHomework(hwPat,T,M),
    pat:pt?{head:pt.head,sub:pt.sub}:null,own:T.own,ref:T.ref||null};
}
// ── Pitcher card step 4: "Why did you stop?" (pitcher-card-design.md section 8, Dec 11) ──
// Asked before the game is saved, only for a short game (under 2 innings) that's going well
// (hits + runs per inning at or below his median of past games, test games left out; with
// fewer than 3 past games, his level's reference median). The answer goes into the one save
// as card.stop ('had' / 'test' / 'skip') and card.test. window._cardStop holds it until then.
function cardShortGoingWell(){
  const pitches=(typeof gameSeq!=='undefined'&&gameSeq.length)?gameSeq:
    (typeof seq!=='undefined'?seq:[]);
  if(!pitches.length) return null;
  const inn=typeof scoreboardData!=='undefined'&&scoreboardData.length?
    scoreboardData.length:Math.max(1,(inningNumber||1)-1);
  if(inn>=2) return null;
  const HIT=['SINGLE','DOUBLE','TRIPLE','HOME RUN'];
  const hits=pitches.filter(function(p){return HIT.indexOf(p.outcome)>=0;}).length||
    (typeof totalHits!=='undefined'?totalHits:0);
  const runs=typeof totalScore!=='undefined'?totalScore:0;
  const k=pitches.filter(function(p){return p.outcome==='STRIKEOUT';}).length;
  const today=(hits+runs)/inn;
  const past=playerGamesFrom(localStorage.getItem('pitchseq-game-history'))
    .filter(function(g){return !(g.card&&g.card.test);}).map(cardResults)
    .filter(function(r){return r;}).map(function(r){return r.v;})
    .sort(function(a,b){return a-b;});
  let med=null;
  if(past.length>=3) med=(past[(past.length-1)>>1]+past[past.length>>1])/2;
  else{const prof=typeof getProfile==='function'?getProfile():null;
    const R=cardRefFor(prof&&prof.ageGroup||'rec12');if(R) med=R.t.results[10];}
  if(med!==null&&today>med) return null; // a short game with a lot of damage: no question
  return {inn:inn,k:k,h:hits,r:runs};
}
// Shows the question and returns true, or returns false when no question is needed. After an
// answer it calls done() (endGame again), which then saves.
function cardAskWhyStop(done){
  let s=null;
  try{if(window._cardStop!==undefined) return false;s=cardShortGoingWell();}
  catch(e){console.warn('Short-game check skipped:',e);return false;}
  if(!s){window._cardStop=null;return false;}
  const ov=document.createElement('div');
  ov.id='card-stop-overlay';
  ov.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;z-index:10001;'
    +'background:rgba(5,8,18,0.6);display:flex;align-items:center;justify-content:center;'
    +'font-family:\'DM Mono\',monospace;';
  const btn=function(v,label,sub,quiet){return '<button data-stop="'+v+'" style="display:block;'
    +'width:100%;text-align:left;padding:10px 12px;margin-top:8px;border-radius:6px;'
    +'cursor:pointer;background:#fff;color:#0c4a6e;border:1px solid '
    +(quiet?'transparent':'#0c4a6e')+';font-family:inherit;font-size:14px;">'+label
    +(sub?'<div style="font-size:11px;color:#475569;margin-top:2px;">'+sub+'</div>':'')
    +'</button>';};
  ov.innerHTML='<div style="background:#fff;border-radius:12px;padding:18px 20px;'
    +'max-width:320px;width:88%;color:#0c4a6e;">'
    +'<div style="font-family:\'Bebas Neue\',sans-serif;font-size:26px;letter-spacing:1px;">'
    +'WHY DID YOU STOP?</div>'
    +'<div style="font-size:12px;color:#475569;">'+s.inn+' inning'+(s.inn===1?'':'s')+' · '
    +s.k+' K · '+s.h+' H · '+s.r+' R</div>'
    +btn('had','Had to stop','Graded as usual')
    +btn('test','Just testing','No grade; left out of your grades, Trends and homework')
    +btn('skip','Skip','',true)+'</div>';
  ov.querySelectorAll('button[data-stop]').forEach(function(b){
    b.onclick=function(){window._cardStop=b.getAttribute('data-stop');ov.remove();done();};});
  document.body.appendChild(ov);
  return true;
}
// ── Pitcher card step 4: test games (design section 8) ──
// A game marked "Just testing" is left out of grades and grade comparisons, homework,
// Trends and the 10-game BUNDLES count; it stays in the scouting report.
function cardNotTest(g){return !(g&&g.card&&g.card.test);}
// The short card after a test game: no grades, pattern or homework; today's heat maps and the
// buttons into the full report. games: his non-test games plus today's, today last.
function cardTestCard(games,n,openFull){
  const prof=typeof getProfile==='function'?getProfile():null;
  const ars=prof&&Array.isArray(prof.arsenal)?prof.arsenal:[];
  const g=games[games.length-1],M=cardMaps(games,ars);
  let h='<div style="max-width:560px;margin:0 auto;padding:20px 16px;">'
    +'<div style="display:flex;justify-content:space-between;align-items:center;'
    +'margin-bottom:12px;"><div><div style="font-family:\'Bebas Neue\',sans-serif;'
    +'font-size:24px;letter-spacing:2px;color:#0c4a6e;">YOUR PITCHER REPORT CARD</div>'
    +'<div style="font-size:11px;color:#475569;">Game '+n+' · '+(g.innings||0)+' inn · '
    +(g.strikeouts||0)+' K · '+(g.hits||0)+' H · '+(g.runsAllowed||0)+' R</div></div>'
    +'<div style="background:#f1f5f9;color:#475569;border-radius:8px;padding:6px 12px;'
    +'font-size:12px;">Test game</div></div>'
    +'<div style="background:#f1f5f9;color:#475569;border-radius:6px;padding:8px 12px;'
    +'font-size:13px;">Test game, not graded. It\'s left out of your grades, Trends and '
    +'homework. Your homework waits for your next game.</div>'
    +'<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;'
    +'margin:16px 0;">'+cardMapHtml('Where you got outs','#15803d','34,197,94',M.outs,true)
    +cardMapHtml('Where they hit you','#dc2626','239,68,68',M.hits,true)
    +cardMapHtml('Go here instead','#2563eb','59,130,246',M.go,false)+'</div>'
    +'<div style="font-size:11px;color:#475569;margin:12px 0 6px;">Want to see why?</div>'
    +'<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">'
    +[['CAREER','Heat maps by count · CAREER'],['BATTER','What the batter expected · BATTER'],
      ['BUNDLES','Am I improving? · BUNDLES'],['COUNTER','Go here instead · COUNTER']]
      .map(function(b){return '<button data-tab="'+b[0]+'" style="padding:6px 10px;'
        +'border:1px solid #0c4a6e;background:#fff;color:#0c4a6e;border-radius:6px;'
        +'font-size:11px;cursor:pointer;">'+b[1]+'</button>';}).join('')+'</div>'
    +'<button data-tab="" style="width:100%;padding:10px;border:none;border-radius:6px;'
    +'background:#0c4a6e;color:#fff;font-family:\'Bebas Neue\',sans-serif;font-size:16px;'
    +'letter-spacing:2px;cursor:pointer;">SEE FULL REPORT</button></div>';
  const ov=document.createElement('div');
  ov.id='pitcher-card-overlay';
  ov.style.cssText='position:fixed;top:0;left:0;width:100%;height:100%;z-index:10000;'
    +'background:#ffffff;overflow-y:auto;font-family:\'DM Mono\',monospace;';
  ov.innerHTML=h;
  ov.querySelectorAll('button[data-tab]').forEach(function(b){
    b.onclick=function(){ov.remove();openFull(b.getAttribute('data-tab')||null);};});
  document.body.appendChild(ov);
  return true;
}
