window.initApp = function() { window.mapsReady = true; };

(function() {
    // 1. CONFIGURAÇÕES & UTILITÁRIOS
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    
    // Música de Fundo
    const bgMusic = new Audio('soundtrack.mp4'); 
    bgMusic.loop = true;
    
    // Som de Alerta (15 segundos finais)
    const alertSound = new Audio('alertsound.mp3');
    alertSound.loop = true;
    alertSound.volume = 0.6; 
    
    // Recupera configurações
    const savedVol = localStorage.getItem('streetduel_volume');
    const savedMuted = localStorage.getItem('streetduel_muted');
    bgMusic.volume = savedVol !== null ? parseFloat(savedVol) : 0.5;
    bgMusic.muted = savedMuted === 'true';

    // Autoplay Fix
    function tryPlayMusic() {
        bgMusic.play().catch(error => {
            const resumeAudio = () => {
                bgMusic.play();
                document.removeEventListener('click', resumeAudio);
                document.removeEventListener('keydown', resumeAudio);
                document.removeEventListener('touchstart', resumeAudio);
            };
            document.addEventListener('click', resumeAudio);
            document.addEventListener('keydown', resumeAudio);
            document.addEventListener('touchstart', resumeAudio);
        });
    }

    function updateMusicState() {
        const slider = document.getElementById('vol-slider');
        const btn = document.getElementById('btn-toggle-music');
        if(slider) slider.value = bgMusic.volume;
        if(btn) btn.textContent = bgMusic.muted ? '🔇' : '🔊';
        localStorage.setItem('streetduel_volume', bgMusic.volume);
        localStorage.setItem('streetduel_muted', bgMusic.muted);
    }

    document.addEventListener('contextmenu', event => event.preventDefault());
    document.addEventListener('keydown', (e) => {
        try {
            if (e.key === 'F12') { e.preventDefault(); return; }
            if (e.ctrlKey && e.shiftKey && ['i','j','c'].includes(e.key.toLowerCase())) { e.preventDefault(); return; }
            if (e.ctrlKey && e.key.toLowerCase() === 'u') { e.preventDefault(); return; }
        } catch (err) {}
    });

    function sanitizeInput(str) {
        if (!str || typeof str !== 'string') return 'Player';
        return str.replace(/[&<>"'/]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','/':'&#x2F;'}[m])).trim().substring(0, 12);
    }

    function showToast(msg) {
        const t = document.getElementById('status-toast');
        if(t) { t.textContent = msg; t.style.display = 'block'; setTimeout(() => t.style.display = 'none', 3000); }
    }

    const sleep = ms => new Promise(r => setTimeout(r, ms));

    function getMultiplier(round) {
        if (round >= 999) return 1;
        if (round <= 2) return 1;    
        if (round === 3) return 1.5; 
        if (round === 4) return 2;   
        if (round === 5) return 3;   
        return 4;                    
    }

    // 2. FIREBASE & ESTADO
    const firebaseConfig = { apiKey: "AIzaSyAlECvDJ76gEA8n8U8NxO61K3gk06-_QJQ", authDomain: "streetduel-93e27.firebaseapp.com", databaseURL: "https://streetduel-93e27-default-rtdb.firebaseio.com", projectId: "streetduel-93e27", storageBucket: "streetduel-93e27.firebasestorage.app", messagingSenderId: "619359734604", appId: "1:619359734604:web:ba640d71589dfb4fad9de9" };
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    const database = firebase.database();
    const auth = firebase.auth(); 

    let state = { 
        name: "Player", 
        photo: null, 
        color: '#'+Math.floor(Math.random()*16777215).toString(16), 
        mode: 'solo', 
        gameId: null, 
        myId: null, 
        isHost: false, 
        mapExpanded: false, 
        roundOver: false, 
        hasGuessed: false, 
        targetLat: 0, 
        targetLng: 0, 
        targetPano: null, 
        totalPlayers: 1, 
        nextLocation: null,
        roundCount: 1,
        myHp: 6000
    };

    let panorama, map, userMarker, revealMarkers = [], countdownInterval, timerRunning = false;
    let confettiActive = false;
    let autoNextInterval = null; 

    // 3. INICIALIZAÇÃO E AUTH
    window.onload = () => {
        setupEventListeners();
        updateMusicState();
        
        auth.onAuthStateChanged((user) => {
            if (user) {
                state.myId = user.uid;
                
                if(user.isAnonymous) {
                    const savedName = localStorage.getItem('streetduel_username');
                    if(savedName) state.name = sanitizeInput(savedName);
                } else {
                    state.name = user.displayName || "Agent";
                    state.photo = user.photoURL;
                }
                
                const dn = document.getElementById('display-name'); 
                if(dn) dn.textContent = state.name;
                document.getElementById('screen-login').classList.add('hidden');
                document.getElementById('screen-menu').classList.remove('hidden'); 
                
                tryPlayMusic();

                const urlParams = new URLSearchParams(window.location.search);
                let urlGameId = urlParams.get('game');
                if (!urlGameId) urlGameId = sessionStorage.getItem('current_game_id');
                else sessionStorage.setItem('current_game_id', urlGameId);

                if (urlGameId) initMultiplayerJoin(urlGameId);
                
                const cp = document.getElementById('my-color-picker'); if(cp) cp.value = state.color;
            } else {
                document.getElementById('screen-login').classList.remove('hidden');
                document.getElementById('screen-menu').classList.add('hidden');
            }
        });
    };

    function loginGoogle() {
        const provider = new firebase.auth.GoogleAuthProvider();
        auth.signInWithPopup(provider).catch((error) => {
            console.error("Login Error:", error);
            showToast("Login Failed: " + error.message);
        });
    }

    function loginGuest() {
        const val = sanitizeInput(document.getElementById('username-input').value);
        if(val) {
            state.name = val;
            localStorage.setItem('streetduel_username', val);
        }
        auth.signInAnonymously().catch(error => {
            showToast("Guest Auth Error: " + error.message);
        });
    }

    function logout() {
        auth.signOut().then(() => {
            window.location.href = window.location.pathname; 
        });
    }

    function setupEventListeners() {
        document.getElementById('btn-login-google').onclick = loginGoogle;
        document.getElementById('btn-login-enter').onclick = loginGuest;
        document.getElementById('btn-logout').onclick = logout;
        
        const slider = document.getElementById('vol-slider');
        if(slider) {
            slider.oninput = (e) => {
                bgMusic.volume = e.target.value;
                bgMusic.muted = false;
                updateMusicState();
                if(bgMusic.paused) tryPlayMusic();
            };
        }
        const btnMute = document.getElementById('btn-toggle-music');
        if(btnMute) {
            btnMute.onclick = () => {
                bgMusic.muted = !bgMusic.muted;
                updateMusicState();
            };
        }
        
        document.getElementById('btn-play-solo').onclick = initSoloMode;
        document.getElementById('btn-create-room').onclick = initMultiplayerCreate;
        document.getElementById('btn-join-room').onclick = joinRoomFromMenu;
        document.getElementById('btn-copy-link').onclick = copyLink;
        const cp = document.getElementById('my-color-picker'); if(cp) cp.onchange = (e) => updateMyColor(e.target.value);
        document.getElementById('btn-start-game').onclick = hostStartGame;
        document.getElementById('btn-exit-lobby').onclick = exitGame;
        document.getElementById('btn-min-podium').onclick = minimizePodium;
        document.getElementById('btn-host-reset').onclick = hostResetGame; 
        document.getElementById('btn-podium-exit').onclick = exitGame;
        document.getElementById('restore-podium-btn').onclick = restorePodium;
        document.getElementById('expand-btn').onclick = toggleMapSize;
        document.getElementById('action-btn').onclick = handleAction;
        const sl = document.getElementById('share-link'); if(sl) sl.onclick = function() { this.select(); };
        document.getElementById('btn-quit-game').onclick = confirmQuit;
        document.getElementById('btn-respawn').onclick = respawnPlayer;
        document.getElementById('btn-mobile-map').onclick = toggleMobileMapVisibility;
    }

    // 4. NAV E LOBBY
    function joinRoomFromMenu() {
        const code = document.getElementById('room-input').value.trim().toUpperCase();
        if(!code) { showToast("Enter a valid code"); return; }
        initMultiplayerJoin(code);
    }
    function exitGame() { 
        sessionStorage.removeItem('current_game_id'); 
        window.location.href = window.location.pathname; 
    }
    function confirmQuit() {
        if(confirm("Exit to Lobby?")) {
            returnToLobbyUI();
            if (state.mode === 'multi') document.getElementById('screen-lobby').classList.remove('hidden');
            else document.getElementById('screen-menu').classList.remove('hidden');
        }
    }
    function respawnPlayer() { if(panorama && state.targetPano) { panorama.setPano(state.targetPano); showToast("Returned to Start"); } }
    
    function toggleMobileMapVisibility() {
        const gu = document.getElementById('game-ui');
        if (gu.classList.contains('mobile-visible')) gu.classList.remove('mobile-visible');
        else gu.classList.add('mobile-visible');
        setTimeout(() => { try { google.maps.event.trigger(map, "resize"); } catch(e){} }, 300);
    }
    function toggleMapSize() {
        if (window.innerWidth <= 768) { document.getElementById('game-ui').classList.remove('mobile-visible'); return; }
        state.mapExpanded = !state.mapExpanded;
        const b = document.getElementById('map-container'); const btn = document.getElementById('expand-btn');
        if(state.mapExpanded) { if(b) b.classList.add('expanded'); if(btn) btn.innerText = "🗕"; }
        else { if(b) b.classList.remove('expanded'); if(btn) btn.innerText = "⤢"; }
        setTimeout(() => { try { google.maps.event.trigger(map, "resize"); } catch(e){} }, 300);
    }

    // 5. MODOS DE JOGO
    function initSoloMode() {
        state.mode = 'solo';
        document.getElementById('screen-menu').classList.add('hidden');
        document.getElementById('loading-overlay').classList.remove('hidden');
        startSoloRound();
    }
    function startSoloRound() {
        findRandomLocation().then(loc => {
            if(loc) { state.targetLat=loc.lat; state.targetLng=loc.lng; state.targetPano=loc.pano; initGameUI(); }
            else setTimeout(startSoloRound, 500);
        });
    }

    function initMultiplayerCreate() {
        state.mode = 'multi'; 
        state.gameId = Math.random().toString(36).substring(2, 7).toUpperCase();
        sessionStorage.setItem('current_game_id', state.gameId);
        
        database.ref(`games/${state.gameId}/owner`).set(state.myId).then(() => {
            state.isHost = true;
            const newUrl = window.location.protocol+"//"+window.location.host+window.location.pathname+'?game='+state.gameId;
            window.history.pushState({path:newUrl},'',newUrl);
            enterLobby();
        });
    }

    function initMultiplayerJoin(id) {
        state.mode = 'multi'; state.gameId = id;
        database.ref(`games/${state.gameId}/owner`).once('value', s => {
            const ownerId = s.val();
            if(ownerId === state.myId) state.isHost = true;
            else state.isHost = false;
            enterLobby();
        });
    }

    function enterLobby() {
        returnToLobbyUI(); 
        document.getElementById('screen-menu').classList.add('hidden');
        document.getElementById('screen-login').classList.add('hidden');
        document.getElementById('screen-lobby').classList.remove('hidden');
        document.getElementById('share-link').value = window.location.href;
        
        const lt = document.querySelector('#screen-lobby h2');
        if(lt) lt.innerHTML = `LOBBY <span class="room-code-highlight">${state.gameId}</span>`;

        database.ref(`games/${state.gameId}/owner`).on('value', s => {
            const ownerId = s.val();
            state.isHost = (ownerId === state.myId);
            const bs = document.getElementById('btn-start-game');
            const wm = document.getElementById('waiting-host-msg');
            const hb = document.getElementById('host-buttons'); 
            const cw = document.getElementById('client-wait');

            if(state.isHost) { 
                if(bs) bs.classList.remove('hidden'); 
                if(wm) wm.classList.add('hidden'); 
                if(hb) hb.classList.remove('hidden');
                if(cw) cw.classList.add('hidden');
                preloadNextLocation(); 
            } else { 
                if(bs) bs.classList.add('hidden'); 
                if(wm) wm.classList.remove('hidden'); 
                if(hb) hb.classList.add('hidden');
                if(cw) cw.classList.remove('hidden');
            }
        });

        database.ref(`games/${state.gameId}/players`).off();
        database.ref(`games/${state.gameId}/round`).off();

        const myRef = database.ref(`games/${state.gameId}/players/${state.myId}`);
        myRef.update({ name: state.name, photo: state.photo, color: state.color, status: 'online', timestamp: Date.now() });
        myRef.onDisconnect().remove();

        database.ref(`games/${state.gameId}/players`).on('value', s => {
            const list = document.getElementById('player-list');
            if(!list) return; list.innerHTML = '';
            const p = s.val() || {};
            state.totalPlayers = Object.keys(p).length || 1;
            if(p[state.myId] && p[state.myId].hp !== undefined) state.myHp = p[state.myId].hp;
            if(Object.keys(p).length === 0) renderLobbyItem({name:state.name, color:state.color, photo:state.photo}, list);
            else Object.values(p).forEach(x => renderLobbyItem(x, list));
            updateIngameHUD(p);
        });

        database.ref(`games/${state.gameId}/round`).on('value', s => {
            const r = s.val();
            if(r && r.status === 'playing') {
                if(r.panoId) { state.targetLat=r.lat; state.targetLng=r.lng; state.targetPano=r.panoId; initGameUI(); }
            } 
            else if (r && r.status === 'countdown') {
                const msg = document.getElementById('auto-next-msg');
                if(msg) { msg.classList.remove('hidden'); msg.textContent = `NEXT ROUND IN: ${r.timeLeft}s`; }
            }
            else if (r && r.status === 'waiting') { returnToLobbyUI(); }
        });

        database.ref(`games/${state.gameId}/roundCount`).on('value', s => { state.roundCount = s.val() || 1; });
        showToast("Connected to Lobby");
    }

    function renderLobbyItem(p, list) {
        const li = document.createElement('li'); li.className = 'player-item';
        let hpInfo = '';
        if (p.hp !== undefined) hpInfo = ` <span style="font-size:0.8em; color:#888;">(${p.hp} HP)</span>`;
        let avatarHTML = `<span class="lobby-dot" style="background:${p.color}"></span>`;
        if(p.photo) { avatarHTML = `<div style="width:24px; height:24px; border-radius:50%; overflow:hidden; display:inline-block; vertical-align:middle; margin-right:10px; border:2px solid ${p.color}"><img src="${p.photo}" style="width:100%; height:100%;"></div>`; }
        li.innerHTML = `<div>${avatarHTML}${sanitizeInput(p.name)}${hpInfo}</div>`;
        list.appendChild(li);
    }
    
    function updateIngameHUD(playersObj) {
        const hud = document.getElementById('ingame-hud');
        if (!hud || hud.classList.contains('hidden')) return;
        hud.innerHTML = '';
        Object.values(playersObj).forEach(p => {
            const isDead = (p.hp !== undefined && p.hp <= 0);
            const hp = (p.hp !== undefined) ? p.hp : 6000;
            const pct = Math.max(0, (hp / 6000) * 100);
            let color = 'var(--success)';
            if(pct < 50) color = 'var(--gold)'; if(pct < 20) color = 'var(--danger)'; if(isDead) color = '#333';
            const div = document.createElement('div');
            div.className = 'hud-player';
            let avatarContent = (p.name||'P').charAt(0).toUpperCase();
            if(p.photo) avatarContent = `<img src="${p.photo}" alt="avatar">`;
            div.innerHTML = `<div class="hud-avatar ${isDead?'hud-dead':''}" style="background:${p.color}; border-color:${isDead?'#333':p.color}">${avatarContent}</div><div class="hud-hp-track"><div class="hud-hp-fill" style="width:${pct}%; background:${color};"></div></div>`;
            hud.appendChild(div);
        });
    }

    function updateMyColor(val) {
        state.color = val;
        if(state.mode === 'multi' && state.gameId) database.ref(`games/${state.gameId}/players/${state.myId}/color`).set(val);
    }

    function preloadNextLocation() {
        if(!state.isHost) return;
        database.ref(`games/${state.gameId}/history`).once('value', s => {
            const hist = Object.values(s.val() || {});
            findRandomLocation(hist).then(loc => { if(loc) state.nextLocation = loc; });
        });
    }

    function hostStartGame() {
        if(!state.isHost) return;
        database.ref(`games/${state.gameId}/guesses`).remove().then(() => {
            database.ref(`games/${state.gameId}/players`).once('value', snapshot => {
                const players = snapshot.val();
                const updates = {};
                database.ref(`games/${state.gameId}/roundCount`).set(1);
                if(players) { Object.keys(players).forEach(key => { updates[`players/${key}/hp`] = 6000; updates[`players/${key}/isDead`] = false; }); }
                database.ref(`games/${state.gameId}`).update(updates).then(() => { triggerLaunch(); });
            });
        });
    }

    function triggerLaunch() {
        if (state.nextLocation) launchGame(state.nextLocation);
        else { showToast("Searching location..."); findRandomLocation().then(loc => { if(loc) launchGame(loc); else showToast("Failed. Try again."); }); }
    }

    function launchGame(loc) {
        database.ref(`games/${state.gameId}/history`).push(loc.pano);
        database.ref(`games/${state.gameId}/round`).set({ status: 'playing', lat: loc.lat, lng: loc.lng, panoId: loc.pano, timestamp: firebase.database.ServerValue.TIMESTAMP });
        state.nextLocation = null;
    }

    // CORREÇÃO: Lógica de Reset Inteligente
    function hostResetGame() {
        if(state.mode === 'solo') { returnToLobbyUI(); startSoloRound(); }
        else { 
            if(autoNextInterval) clearInterval(autoNextInterval);
            // Se o jogo acabou (999), RESETA tudo (StartGame). Se não, apenas limpa guesses e avança.
            if(state.roundCount >= 999) {
                hostStartGame();
            } else {
                database.ref(`games/${state.gameId}/guesses`).remove();
                database.ref(`games/${state.gameId}/roundCount`).transaction(c => (c || 1) + 1);
                triggerLaunch();
            }
        }
    }

    function initGameUI() {
        if(!window.mapsReady) { setTimeout(initGameUI, 100); return; }
        stopConfetti(); clearAllMarkers();
        document.getElementById('loading-overlay').classList.remove('hidden');
        document.getElementById('screen-lobby').classList.add('hidden');
        document.getElementById('podium-overlay').classList.add('hidden');
        document.getElementById('game-ui').classList.remove('hidden');
        document.getElementById('game-ui').classList.remove('mobile-visible');
        document.getElementById('ingame-hud').classList.remove('hidden');
        document.getElementById('game-controls-right').classList.remove('hidden');
        document.getElementById('btn-respawn').classList.remove('hidden');
        document.getElementById('btn-mobile-map').classList.remove('hidden');
        state.roundOver = false; state.hasGuessed = false; state.mapExpanded = false;
        
        const btn = document.getElementById('action-btn');
        if(btn) { btn.disabled=false; btn.innerText="CONFIRM LOCATION"; btn.style.background="var(--moss-gradient)"; btn.style.color="white"; }
        
        const mc = document.getElementById('map-container'); if(mc) mc.classList.remove('expanded');
        const eb = document.getElementById('expand-btn'); if(eb) eb.innerText="⤢";
        panorama = new google.maps.StreetViewPanorama(document.getElementById('street-view'), {
            position:{lat:0,lng:0}, pov:{heading:0,pitch:0}, zoom:1,
            addressControl:false, showRoadLabels:false, fullscreenControl:false, motionTracking:false
        });
        if(state.targetPano) panorama.setPano(state.targetPano);
        panorama.addListener('status_changed', () => {
            if(panorama.getStatus()==='OK') {
                document.getElementById('loading-overlay').classList.add('hidden');
                document.getElementById('street-view').classList.add('street-visible');
            }
        });
        if(!map) {
            map = new google.maps.Map(document.getElementById('guess-map'), {
                center:{lat:0,lng:0}, zoom:1, disableDefaultUI:true,
                restriction:{latLngBounds:{north:85,south:-85,west:-180,east:180}, strictBounds:true}
            });
            map.addListener("click", (e) => {
                if(state.roundOver) return;
                if(userMarker) userMarker.setMap(null);
                userMarker = new google.maps.Marker({
                    position:e.latLng, map:map,
                    icon:{path:google.maps.SymbolPath.CIRCLE, scale:6, fillColor:state.color, fillOpacity:1, strokeColor:'white', strokeWeight:2}
                });
                const ab=document.getElementById('action-btn'); if(ab) ab.disabled=false;
            });
        } else { map.setCenter({lat:0,lng:0}); map.setZoom(1); }
        if(state.mode === 'multi') {
            database.ref(`games/${state.gameId}/guesses`).off();
            database.ref(`games/${state.gameId}/guesses`).on('value', handleGuesses);
            database.ref(`games/${state.gameId}/players`).once('value', s=>updateIngameHUD(s.val()||{}));
        }
    }

    function clearAllMarkers() {
        if(userMarker) { userMarker.setMap(null); userMarker=null; }
        if(revealMarkers.length>0) { revealMarkers.forEach(m=>m.setMap(null)); }
        revealMarkers=[];
    }

    function returnToLobbyUI() {
        stopConfetti();
        alertSound.pause(); alertSound.currentTime = 0;
        document.getElementById('podium-overlay').classList.add('hidden');
        document.getElementById('game-ui').classList.add('hidden');
        document.getElementById('game-ui').classList.remove('mobile-visible');
        document.getElementById('ingame-hud').classList.add('hidden'); 
        document.getElementById('game-controls-right').classList.add('hidden');
        document.getElementById('btn-respawn').classList.add('hidden');
        document.getElementById('btn-mobile-map').classList.add('hidden');
        document.getElementById('street-view').classList.remove('street-visible');
        if(state.mode === 'multi') document.getElementById('screen-lobby').classList.remove('hidden');
    }

    function handleAction() {
        const btn = document.getElementById('action-btn');
        if(!btn) return;
        if(btn.innerText.includes("CONFIRM")) makeGuess(); else restorePodium();
    }
    function makeGuess() {
        if(state.roundOver) return;
        state.hasGuessed = true;
        const btn = document.getElementById('action-btn');
        if(btn) { btn.disabled=true; btn.innerText="LOCATION LOCKED"; }
        let distMeters=null, distKm=null, score=0, lat=0, lng=0;
        try {
            if(userMarker && state.targetLat) {
                lat = userMarker.getPosition().lat(); lng = userMarker.getPosition().lng();
                const actual = new google.maps.LatLng(state.targetLat, state.targetLng);
                distMeters = Math.round(google.maps.geometry.spherical.computeDistanceBetween(userMarker.getPosition(), actual));
                distKm = Math.round(distMeters/1000);
                score = Math.round(5000 * Math.exp(-distKm/2000));
            }
        } catch(e) { console.error(e); }
        const guessData = { score:score, distance:distKm, distanceMeters:distMeters, lat:lat, lng:lng, playerName:state.name, playerColor:state.color, playerId: state.myId, timedOut:(distMeters===null) };
        if(state.mode==='solo') revealResults({ me: guessData });
        else {
            database.ref(`games/${state.gameId}/guesses/${state.myId}`).set(guessData);
            if(state.totalPlayers===1) { setTimeout(() => { database.ref(`games/${state.gameId}/guesses`).once('value', s=>{if(s.val())revealResults(s.val());}); }, 500); }
        }
    }
    function handleGuesses(snap) {
        const guesses = snap.val() || {};
        const count = Object.keys(guesses).length;
        if(count >= state.totalPlayers && state.totalPlayers > 0) {
            if(timerRunning) { 
                clearInterval(countdownInterval); 
                timerRunning=false; 
                alertSound.pause(); alertSound.currentTime = 0;
                const tc=document.getElementById('timer-container'); if(tc) tc.style.display='none'; 
            }
            if(!state.roundOver) revealResults(guesses);
        } else if(count>0 && !timerRunning && !state.roundOver) startTimer();
    }
    
    function startTimer() {
        if(timerRunning) return; 
        timerRunning=true; 
        alertSound.currentTime = 0;
        alertSound.play().catch(e=>{});
        const tc=document.getElementById('timer-container'); if(tc) tc.style.display='block';
        showToast("HURRY! 15 SECONDS!");
        let t=15; const bar=document.getElementById('timer-bar'); if(bar) bar.style.width='100%';
        countdownInterval = setInterval(()=>{
            t--; if(bar) bar.style.width=(t/15*100)+'%';
            if(t<=0) { 
                clearInterval(countdownInterval); 
                timerRunning=false; 
                alertSound.pause(); alertSound.currentTime = 0;
                if(tc) tc.style.display='none'; 
                if(!state.hasGuessed) makeGuess(); 
            }
        }, 1000);
    }

    // CORREÇÃO: "SPOILER FIX" - ATUALIZA DB SÓ DEPOIS DA ANIMAÇÃO
    async function revealResults(guesses) {
        if(state.roundOver) return; 
        state.roundOver = true;
        alertSound.pause(); alertSound.currentTime = 0;
        if(state.mode === 'multi') database.ref(`games/${state.gameId}/guesses`).off();
        
        const gu = document.getElementById('game-ui');
        gu.classList.add('mobile-visible');
        if(!state.mapExpanded && window.innerWidth > 768) toggleMapSize();
        
        const btn = document.getElementById('action-btn');
        if(btn) { btn.innerText="CALCULATING..."; btn.disabled=true; btn.style.background="#333"; btn.style.color="#888"; }
        
        let results = Object.values(guesses).sort((a,b)=>(b.score||0)-(a.score||0));
        const multiplier = getMultiplier(state.roundCount);

        // Objeto para guardar updates futuros
        let pendingUpdates = null;

        if (state.mode === 'multi' && state.isHost) {
            const playersSnap = await database.ref(`games/${state.gameId}/players`).once('value');
            const currentPlayers = playersSnap.val() || {};
            const updates = {};
            let aliveCount = 0;
            
            // 1. Max Score (validos)
            let validMaxScore = 0;
            results.forEach(r => {
                const pId = r.playerId;
                if(pId && currentPlayers[pId]) {
                    const hp = currentPlayers[pId].hp !== undefined ? parseInt(currentPlayers[pId].hp) : 0;
                    if(hp > 0 && r.score > validMaxScore) validMaxScore = r.score;
                }
            });

            // 2. Calcula dano (NÃO ENVIA AINDA)
            results.forEach(r => {
                const pId = r.playerId; 
                if(pId && currentPlayers[pId]) {
                    if (currentPlayers[pId].hp !== undefined) {
                        let hp = parseInt(currentPlayers[pId].hp);
                        if (hp > 0) {
                            const score = r.timedOut ? 0 : (r.score || 0);
                            const damage = Math.round((validMaxScore - score) * multiplier);
                            r.oldHp = hp; // Guarda o HP antes do dano
                            hp -= damage;
                            if(hp < 0) hp = 0;
                            updates[`players/${pId}/hp`] = hp;
                            if(hp === 0) updates[`players/${pId}/isDead`] = true;
                            r.damageTaken = damage; r.currentHp = hp; r.isDead = (hp === 0);
                        } else {
                            r.oldHp = 0; r.damageTaken = 0; r.currentHp = 0; r.isDead = true;
                        }
                    }
                }
            });
            
            Object.keys(currentPlayers).forEach(k => {
                let p = currentPlayers[k];
                let finalHp = updates[`players/${k}/hp`] !== undefined ? updates[`players/${k}/hp`] : p.hp;
                if(finalHp > 0) aliveCount++;
            });
            
            if (aliveCount <= 1 && state.roundCount > 1) {
                updates[`roundCount`] = 999; 
            }
            
            // Armazena updates para depois
            pendingUpdates = updates;
        
        } else if (state.mode === 'multi' && !state.isHost) {
            await sleep(500); 
            const pSnap = await database.ref(`games/${state.gameId}/players`).once('value');
            const pData = pSnap.val() || {};
            
            let localMax = 0;
            results.forEach(r => { if(r.score > localMax) localMax = r.score; });

            results.forEach(r => {
                const pId = r.playerId;
                if(pId && pData[pId]) {
                    const oldHp = pData[pId].hp !== undefined ? pData[pId].hp : 6000;
                    r.oldHp = oldHp; // HP no inicio da revelação
                    
                    if (oldHp > 0) {
                         const score = r.timedOut ? 0 : (r.score || 0);
                         const estimatedDmg = Math.round((localMax - score) * multiplier);
                         r.damageTaken = estimatedDmg; 
                         r.currentHp = Math.max(0, oldHp - estimatedDmg);
                         r.isDead = (r.currentHp <= 0);
                    } else {
                         r.damageTaken = 0; r.currentHp = 0; r.isDead = true;
                    }
                }
            });
        }

        // --- MAPA (FLYOVER) ---
        for(const r of results) {
            if(r.lat!==0 && !r.timedOut) {
                const isGhost = (r.currentHp === 0 || r.isDead);
                if (!isGhost || (isGhost && r.playerId === state.myId)) {
                    await sleep(600); 
                    playSound('reveal');
                    const pos={lat:r.lat,lng:r.lng}; 
                    try{ map.setZoom(2); }catch(e){} await sleep(300); 
                    try{ map.panTo(pos); }catch(e){} await sleep(600); 
                    try{ map.setZoom(6); }catch(e){} await sleep(400); 
                    const opacity = isGhost ? 0.6 : 1;
                    const m = new google.maps.Marker({ position:pos, map:map, icon: { path: google.maps.SymbolPath.CIRCLE, scale: 10, fillColor: r.playerColor, fillOpacity: opacity, strokeColor: 'black', strokeWeight: 2 }, label: null });
                    revealMarkers.push(m); showToast(sanitizeInput(r.playerName));
                }
            }
        }
        
        const actual = new google.maps.LatLng(state.targetLat, state.targetLng);
        await sleep(600); 
        try{ map.setZoom(2); }catch(e){} await sleep(300);
        try{ map.panTo(actual); }catch(e){} await sleep(600);
        try{ map.setZoom(6); }catch(e){} await sleep(400);
        await sleep(200); playSound('win');

        const realM = new google.maps.Marker({ position: actual, map: map, icon: { path: google.maps.SymbolPath.CIRCLE, scale: 8, fillColor: '#EF4444', fillOpacity: 1, strokeColor: 'black', strokeWeight: 2 }, animation: google.maps.Animation.DROP, zIndex: 1000 });
        revealMarkers.push(realM);

        results.forEach(r => {
            if(r.lat!==0 && !r.timedOut) {
                const isGhost = (r.currentHp === 0 || r.isDead);
                if (!isGhost || (isGhost && r.playerId === state.myId)) {
                    const line = new google.maps.Polyline({ path:[{lat:r.lat,lng:r.lng}, actual], map:map, strokeOpacity:0, icons:[{icon:{path:'M 0,-1 0,1', strokeOpacity:1, scale:2, strokeColor:r.playerColor}, offset:'0', repeat:'15px'}] });
                    revealMarkers.push(line);
                }
            }
        });

        await sleep(1000); 
        startConfetti(); 
        
        // --- SÓ AGORA ATUALIZA O BANCO (FIM DO SPOILER) ---
        if (state.mode === 'multi' && state.isHost && pendingUpdates) {
            await database.ref(`games/${state.gameId}`).update(pendingUpdates);
            
            if (!pendingUpdates.roundCount || pendingUpdates.roundCount !== 999) {
                startAutoNextRound();
            }
        }
        
        showPodiumUI(results);
        
        if(btn) { btn.innerText="🏆 VIEW RESULTS"; btn.disabled=false; btn.style.background="var(--gold)"; btn.style.color="black"; }
    }

    function startAutoNextRound() {
        database.ref(`games/${state.gameId}/history`).once('value', s => {
            const hist = Object.values(s.val() || {});
            findRandomLocation(hist).then(loc => { if(loc) state.nextLocation = loc; });
        });
        let countdown = 30; 
        database.ref(`games/${state.gameId}/round`).update({ status: 'countdown', timeLeft: countdown });
        autoNextInterval = setInterval(() => {
            countdown--;
            if(countdown > 0) {
                database.ref(`games/${state.gameId}/round`).update({ timeLeft: countdown });
            } else {
                clearInterval(autoNextInterval);
                database.ref(`games/${state.gameId}/guesses`).remove();
                database.ref(`games/${state.gameId}/roundCount`).transaction(c => (c||1) + 1);
                triggerLaunch();
            }
        }, 1000);
    }

    function showPodiumUI(results) {
        const list = document.getElementById('podium-list'); if(list) list.innerHTML='';
        const po = document.getElementById('podium-overlay'); if(po) po.classList.remove('hidden');
        setTimeout(()=>{const pc=document.getElementById('podium-card'); if(pc) pc.classList.add('podium-visible');},50);
        const amsg = document.getElementById('auto-next-msg');
        if(state.mode === 'multi') amsg.classList.remove('hidden');
        else amsg.classList.add('hidden');
        if(state.mode==='solo') {
            const pt=document.querySelector('.podium-title'); if(pt) pt.textContent="MISSION REPORT";
            const hb=document.getElementById('host-buttons'); if(hb) hb.classList.remove('hidden');
            const cw=document.getElementById('client-wait'); if(cw) cw.classList.add('hidden');
            renderSoloResult(results[0]||{score:0,distance:null}, list);
        } else {
            const alive = results.filter(r => !r.isDead).length;
            const pt=document.querySelector('.podium-title'); 
            if (alive <= 1 && state.roundCount > 1) pt.textContent = "GAME OVER"; 
            else pt.textContent = "ROUND RESULTS";
            renderMultiplayerPodium(results, list);
            const hb=document.getElementById('host-buttons'); const cw=document.getElementById('client-wait');
            if(state.isHost) { if(hb)hb.classList.remove('hidden'); if(cw)cw.classList.add('hidden'); }
            else { if(hb)hb.classList.add('hidden'); if(cw)cw.classList.remove('hidden'); }
        }
    }

    function renderSoloResult(data, container) {
        const s=(data&&data.score)?data.score:0;
        let title="LOST TOURIST", color="#71717a";
        if(s===5000){title="LEGENDARY AGENT 👑";color="#F59E0B";}
        else if(s>=4500){title="GEOGUESS SNIPER 🎯";color="#10B981";}
        else if(s>=3000){title="FIELD OPERATIVE 🕵️";color="#3B82F6";}
        else if(s>=1000){title="ROOKIE SCOUT 🧭";color="#a1a1aa";}
        else{title="NEED A GPS? 🛰️";color="#EF4444";}
        if(!container) return;
        container.innerHTML = `<div class="solo-container"><div class="solo-rank-title" style="color:${color}">${title}</div><div class="solo-score-big" style="color:${color}">${s}</div><div class="solo-dist-label">Distance Error: <strong>${(data&&data.distance!==null)?data.distance+'km':'N/A'}</strong></div><div class="xp-bar-bg"><div class="xp-bar-fill" style="background:${color}"></div></div></div>`;
        setTimeout(()=>{const b=container.querySelector('.xp-bar-fill'); if(b) b.style.width=(s/5000*100)+'%';},100);
    }

    function renderMultiplayerPodium(results, list) {
        if(!list) return;
        const mult = getMultiplier(state.roundCount);
        const infoHeader = document.createElement('div');
        infoHeader.style.cssText = "text-align:center; color:#888; margin-bottom:15px; font-size:0.9rem; text-transform:uppercase; letter-spacing:1px;";
        const alivePlayers = results.filter(r => !r.isDead);
        if (alivePlayers.length === 1 && state.roundCount > 1) {
             infoHeader.innerHTML = `<span style="color:var(--gold); font-size:1.2rem; font-weight:900;">👑 WINNER: ${sanitizeInput(alivePlayers[0].playerName)} 👑</span>`;
             const amsg = document.getElementById('auto-next-msg'); if(amsg) amsg.classList.add('hidden');
        } else {
             infoHeader.innerHTML = `Multiplier: <span style="color:var(--danger); font-weight:bold;">${mult}x</span>`;
        }
        list.appendChild(infoHeader);
        
        results.forEach((r,i)=>{
            const isDead = (r.currentHp <= 0);
            
            const oldHp = (r.oldHp !== undefined) ? r.oldHp : 6000;
            const currentHp = (r.currentHp !== undefined) ? r.currentHp : 6000;
            
            const startPct = Math.min(100, Math.max(0, (oldHp / 6000) * 100));
            const endPct = Math.min(100, Math.max(0, (currentHp / 6000) * 100));
            const damagePct = startPct; 

            let cls = 'rank-row';
            if (isDead) cls += ' dead-player'; 
            else if (i===0 && r.damageTaken === 0) cls = 'rank-1';
            
            let avatarContent = (r.playerName||'P').charAt(0).toUpperCase();
            // Precisaríamos ter salvo a foto no guess para mostrar aqui também.
            // Para consistência, podemos buscar do HUD ou cache, mas a letra é segura.
            
            let distText = (r.distance !== null && r.distance !== undefined) ? `${r.distance} km` : 'N/A';
            
            const li = document.createElement('div'); 
            li.className = cls;
            
            const html = `
                <div class="podium-player-header">
                    <div class="podium-avatar-group">
                        <div class="podium-avatar" style="border-color:${r.playerColor}">${avatarContent}</div>
                        <div style="text-align:left;">
                            <div class="podium-name" style="${isDead ? 'text-decoration:line-through; color:#666;' : ''}">${sanitizeInput(r.playerName)}</div>
                            <div class="podium-distance">${distText}</div>
                        </div>
                    </div>
                    <div class="podium-stats">
                        <span class="podium-damage">${r.damageTaken > 0 ? -r.damageTaken : ''}</span>
                        <span class="podium-score">${r.score} pts</span>
                    </div>
                </div>
                
                <div class="podium-hp-container">
                    <div class="podium-hp-damage" style="width:${damagePct}%"></div>
                    <div class="podium-hp-bar" style="width:${startPct}%"></div>
                </div>
                
                <div class="podium-hp-text">
                    <span>${currentHp} HP</span>
                    <span>6000</span>
                </div>
            `;
            
            li.innerHTML = html;
            list.appendChild(li);
            
            setTimeout(() => {
                const bar = li.querySelector('.podium-hp-bar');
                if(bar) bar.style.width = endPct + '%';
            }, 100);
        });
    }

    function findRandomLocation(history=[]) {
        return new Promise(resolve => {
            if(!window.mapsReady) { setTimeout(()=>resolve(null),500); return; }
            const sv=new google.maps.StreetViewService();
            let t=0;
            function tryLoc() {
                t++; if(t>15) { resolve(null); return; }
                let lat=(Math.random()*140)-70, lng=(Math.random()*360)-180;
                sv.getPanorama({location:{lat,lng}, radius:100000, source:google.maps.StreetViewSource.OUTDOOR}, (d,s)=>{
                    if(s==='OK' && d.location && d.location.pano) {
                        if(history && history.includes(d.location.pano)) tryLoc();
                        else resolve({lat:d.location.latLng.lat(), lng:d.location.latLng.lng(), pano:d.location.pano});
                    } else tryLoc();
                });
            }
            tryLoc();
        });
    }
    function copyLink() {
        const inp = document.getElementById("share-link"); if(!inp) return;
        inp.select(); inp.setSelectionRange(0,99999);
        try { navigator.clipboard.writeText(inp.value).then(()=>showToast("Link Copied!")); } catch(e) { try{document.execCommand("copy");}catch(err){}; showToast("Link Copied!"); }
    }
    function minimizePodium() { const po=document.getElementById('podium-overlay'); if(po) po.classList.add('hidden'); const b=document.getElementById('restore-podium-btn'); if(b) b.classList.remove('hidden'); }
    function restorePodium() { const po=document.getElementById('podium-overlay'); if(po) po.classList.remove('hidden'); const b=document.getElementById('restore-podium-btn'); if(b) b.classList.add('hidden'); }
    
    function playSound(n) { try{if(!audioCtx)return; if(audioCtx.state==='suspended')audioCtx.resume(); const o=audioCtx.createOscillator(), g=audioCtx.createGain(); o.connect(g); g.connect(audioCtx.destination); o.type='sine'; o.frequency.value=(n==='alert')?880:(n==='win')?660:440; g.gain.value=0.001; o.start(); g.gain.exponentialRampToValueAtTime(0.00001,audioCtx.currentTime+0.18); o.stop(audioCtx.currentTime+0.2);}catch(e){} }
    function startConfetti() {
        if(confettiActive) return; confettiActive=true;
        const c=document.getElementById('confetti-canvas'); if(!c) return;
        const x=c.getContext('2d'); c.width=window.innerWidth; c.height=window.innerHeight;
        const p=[]; for(let i=0;i<100;i++) p.push({x:Math.random()*c.width,y:Math.random()*c.height-c.height,c:['#F59E0B','#EF4444','#10B981','#3B82F6'][Math.floor(Math.random()*4)],s:Math.random()*8+4,sy:Math.random()*3+2,sx:Math.random()*2-1});
        function a(){if(!confettiActive){x.clearRect(0,0,c.width,c.height);return;} x.clearRect(0,0,c.width,c.height);let k=false;p.forEach(z=>{z.y+=z.sy;z.x+=z.sx;if(z.y<c.height)k=true;x.fillStyle=z.c;x.fillRect(z.x,z.y,z.s,z.s)});requestAnimationFrame(a);} a();
    }
    function stopConfetti() { confettiActive=false; const c=document.getElementById('confetti-canvas'); if(c) c.getContext('2d').clearRect(0,0,c.width,c.height); }
})();