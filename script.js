/* --- CONFIGURATION --- */
firebase.initializeApp({
  apiKey: "AIzaSyBJVZi7O_8Uonn5UYppp83oyB6XNZWjDIQ",
  authDomain: "secret-calculator-chat-a3145.firebaseapp.com",
  projectId: "secret-calculator-chat-a3145"
});
const db = firebase.firestore();

/* --- DEBUG LOGGER --- */
function debugLog(msg, isError = false) {
    const logDiv = document.createElement("div");
    logDiv.style.padding = "5px"; logDiv.style.fontSize = "10px"; logDiv.style.fontFamily = "monospace";
    logDiv.style.borderBottom = "1px solid #333"; logDiv.style.color = isError ? "#ff4444" : "#00ff00";
    logDiv.textContent = "> " + msg;
    
    // Log to correct screen
    if(document.getElementById("joinScreen").classList.contains("active")) { 
        document.querySelector(".joinBox").appendChild(logDiv); 
    } else { 
        const chat = document.getElementById("messages"); 
        chat.appendChild(logDiv); 
        chat.scrollTop = chat.scrollHeight; 
    }
    console.log(msg);
}

/* --- 1. PERSISTENCE & INSTALL --- */
if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().then(granted => console.log("Persistence granted:", granted)); }

let deferredPrompt;
const installBtn = document.getElementById('installBtn');

// STANDARD SETUP
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./OneSignalSDKWorker.js')
    .then(reg => console.log('SW Registered'))
    .catch(err => debugLog('SW Failed: ' + err.message, true));
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; installBtn.style.display = 'block'; });
installBtn.addEventListener('click', () => { installBtn.style.display = 'none'; if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt.userChoice.then(() => { deferredPrompt = null; }); } });

/* --- 2. CALCULATOR LOGIC --- */
let expr = "", raw = "";
const calcDisplay = document.getElementById("calcDisplay");
const calculatorScreen = document.getElementById("calculatorScreen");
const joinScreen = document.getElementById("joinScreen");
const chatScreen = document.getElementById("chatScreen");

function press(v){ expr+=v; raw+=v; calcDisplay.textContent=expr; }
function clearAll(){ expr=""; raw=""; calcDisplay.textContent="0"; }
function backspace(){ expr=expr.slice(0,-1); raw=raw.slice(0,-1); calcDisplay.textContent=expr||"0"; }

function calculate(){
  const cleaned = raw.replace(/[^0-9+]/g,"");
  if(cleaned === "2+0+0+2"){ calculatorScreen.classList.remove("active"); joinScreen.classList.add("active"); clearAll(); return; }
  try{ expr=eval(expr).toString(); calcDisplay.textContent=expr; raw=""; } catch{ clearAll(); }
}

/* --- 3. CHAT LOGIC --- */
const roomInput = document.getElementById("roomInput");
const userInput = document.getElementById("userInput");
const roomTitle = document.getElementById("roomTitle");
const messages = document.getElementById("messages");
const msgInput = document.getElementById("msgInput");
const replyPreview = document.getElementById("replyPreview");
const replyUser = document.getElementById("replyUser");
const replyText = document.getElementById("replyText");
const hideBtn = document.getElementById("hideBtn");

// UI Elements
const typingIndicator = document.getElementById("typingIndicator");
const stickyDateBadge = document.getElementById("stickyDateBadge");
const reactionMenu = document.getElementById("reactionMenu");
const reactionOverlay = document.getElementById("reactionOverlay");
const emojiPickerOverlay = document.getElementById("emojiPickerOverlay");
const emojiPickerContent = document.getElementById("emojiPickerContent");
const imgInput = document.getElementById("imgInput");
const imageViewer = document.getElementById("imageViewer");
const fullScreenImg = document.getElementById("fullScreenImg");

let room, user;
let replyTo = null; 
let loginTime = 0; 
let typingTimeout = null;
let scrollTimeout = null;

let currentReactionMsgId = null; 
let currentReactionImgSrc = null; 
let longPressVibrated = false;

// Emoji Setup
const DEFAULT_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
let recentEmojis = JSON.parse(localStorage.getItem('recentEmojis')) || [];
const FULL_EMOJI_LIST = "😀😃😄😁😆😅😂🤣🥲☺️😊😇🙂🙃😉😌😍🥰😘😗😙😚😋😛😝😜🤪🤨🧐🤓😎🥸🤩🥳😏😒😞😔😟😕🙁☹️😣"; 

function initEmojiPicker(){
    const emojis = [...FULL_EMOJI_LIST]; emojiPickerContent.innerHTML = "";
    emojis.forEach(e => { const span = document.createElement("div"); span.className = "picker-emoji"; span.textContent = e; span.onclick = () => { applyReaction(e); closeEmojiPicker(); }; emojiPickerContent.appendChild(span); });
}
initEmojiPicker();

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && room) { markUnreadAsRead(); } });
imgInput.addEventListener('change', (e) => { const files = e.target.files; if(files && files.length > 0){ Array.from(files).forEach(file => { compressAndSend(file); }); } });

function compressAndSend(file) {
    const reader = new FileReader(); reader.readAsDataURL(file);
    reader.onload = (event) => {
        const img = new Image(); img.src = event.target.result;
        img.onload = () => {
            const canvas = document.createElement('canvas'); const MAX_WIDTH = 800; const scaleSize = MAX_WIDTH / img.width;
            canvas.width = MAX_WIDTH; canvas.height = img.height * scaleSize;
            const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.7); 
            const payload = { user: user, text: "📷 Image", image: dataUrl, time: Date.now(), status: "sent", reply: null, reactions: {} };
            db.collection("rooms").doc(room).collection("msgs").add(payload);
            sendOneSignalNotification("New Image", "Check calculator.");
        }
    }
}

// --- UPDATED: JOIN & ONESIGNAL INIT ---
document.getElementById('joinBtn').addEventListener('click', async () => {
  room = roomInput.value.trim();
  user = userInput.value.trim();
  if(!room || !user) return;

  // 1. Switch Screen
  joinScreen.classList.remove("active");
  chatScreen.classList.add("active");
  
  roomTitle.innerHTML = `<span style="font-weight:700; color:#fff;">ChatGPT</span><span style="font-weight:400; color:#999; margin-left:1px;">.${room}</span>`;
  loginTime = Date.now();

  // 2. Debug Log inside Chat
  debugLog("Initializing Chat & Push...");

  // 3. OneSignal Setup
  if (window.OneSignalDeferred) {
      window.OneSignalDeferred.push(async function(OneSignal) {
          try {
              // A. Login User
              await OneSignal.login(user);
              debugLog("👤 User ID Set: " + user);

              // B. Request Permission (Must be 'granted')
              let permission = OneSignal.Notifications.permission;
              if (!permission) {
                  debugLog("⚠️ Requesting Permission...");
                  await OneSignal.Notifications.requestPermission();
              }
              
              // C. Check if Blocked
              if (OneSignal.Notifications.permission === "granted") {
                  debugLog("✅ Permission GRANTED");
              } else {
                  debugLog("❌ Permission BLOCKED/DENIED. Check Browser Settings!", true);
              }

              // D. Add Tags (Critical for Room targeting)
              debugLog("🏷️ Tagging: room=" + room);
              await OneSignal.User.addTags({ room: room, user_name: user });
              debugLog("✅ Tags Saved. You are ready.");
              
          } catch(e) {
              debugLog("OneSignal Setup Error: " + e.message, true);
          }
      });
  } else {
      debugLog("❌ OneSignal SDK not loaded.", true);
  }

  // 4. Firestore Setup
  db.collection("rooms").doc(room).set({ created: true, lastActive: Date.now() }, { merge: true });

  msgInput.addEventListener('input', () => {
    db.collection("rooms").doc(room).set({ typingUser: user }, { merge: true });
    if (typingTimeout) clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => { db.collection("rooms").doc(room).update({ typingUser: firebase.firestore.FieldValue.delete() }).catch(err => {}); }, 2500);
  });

  // Typing & Message Listeners
  let isOtherTyping = false;
  const renderTypingBubble = () => {
      const existing = document.getElementById('typingRow'); if(existing) existing.remove();
      if(isOtherTyping) { const row = document.createElement('div'); row.id = "typingRow"; row.className = "typing-row"; row.innerHTML = `<div class="msg-wrapper"><div class="typing-bubble"><div class="typing-dot"></div><div class="typing-dot"></div><div class="typing-dot"></div></div></div>`; messages.appendChild(row); messages.scrollTop = messages.scrollHeight; }
  };

  db.collection("rooms").doc(room).onSnapshot(doc => {
    if(!doc.exists) return; const data = doc.data(); isOtherTyping = (data && data.typingUser && data.typingUser !== user); renderTypingBubble();
  });

  messages.addEventListener('scroll', () => {
    stickyDateBadge.classList.add("visible");
    const msgRows = document.querySelectorAll('.msg-row'); let topMsg = null;
    for (let msg of msgRows) { const rect = msg.getBoundingClientRect(); if (rect.top >= 60 && rect.top < window.innerHeight) { topMsg = msg; break; } }
    if (topMsg) { const ts = parseInt(topMsg.getAttribute("data-time")); if (ts) stickyDateBadge.textContent = getDateLabel(ts); }
    if (scrollTimeout) clearTimeout(scrollTimeout); scrollTimeout = setTimeout(() => { stickyDateBadge.classList.remove("visible"); }, 1000);
  });

  db.collection("rooms").doc(room).collection("msgs").orderBy("time").onSnapshot({ includeMetadataChanges: true }, snapshot => {
      let shouldScroll = (messages.scrollHeight - messages.scrollTop - messages.clientHeight < 100 || snapshot.docChanges().length > 1);
      snapshot.docChanges().forEach(change => {
        const data = change.doc.data(); const docId = change.doc.id;
        if (change.type === "added" && !change.doc.metadata.hasPendingWrites) {
          if (data.user !== user) {
            if (data.status === "sent") { db.collection("rooms").doc(room).collection("msgs").doc(docId).update({ status: "delivered" }); }
            if (document.visibilityState === "visible" && data.status !== "read") { db.collection("rooms").doc(room).collection("msgs").doc(docId).update({ status: "read" }); }
            if (data.time > loginTime && !snapshot.metadata.fromCache) { if (document.visibilityState === 'hidden') { sendLocalNotification(); } if (navigator.vibrate) navigator.vibrate(200); }
          }
        }
      });
      messages.innerHTML = ""; let prevUser = null, prevDateString = null; 
      snapshot.forEach(doc => {
        const data = doc.data(); const msgDateString = new Date(data.time).toDateString(); 
        if (msgDateString !== prevDateString) { renderDateBadge(data.time); prevDateString = msgDateString; }
        render(doc.id, data, prevUser, doc.metadata.hasPendingWrites); prevUser = data.user;
      });
      renderTypingBubble(); if(shouldScroll) messages.scrollTop = messages.scrollHeight;
    });
});

function scrollToBottom() { messages.scrollTop = messages.scrollHeight; }

/* --- REACTION & UI FUNCTIONS --- */
function buildReactionMenu(isImage) {
    reactionMenu.innerHTML = ''; 
    if(isImage) { const fsBtn = document.createElement('span'); fsBtn.className = 'fs-btn'; fsBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M15 3l2.3 2.3-2.89 2.87 1.42 1.42L18.7 6.7 21 9V3zM3 9l2.3-2.3 2.87 2.89 1.42-1.42L6.7 5.3 9 3H3zm6 12l-2.3-2.3 2.89-2.87-1.42-1.42L5.3 17.3 3 15v6zm12-6l-2.3 2.3-2.87-2.89-1.42 1.42 2.89 2.87L15 21h6z"/></svg>`; fsBtn.onclick = () => openFullScreen(isImage); reactionMenu.appendChild(fsBtn); }
    DEFAULT_EMOJIS.forEach(emoji => { const span = document.createElement('span'); span.textContent = emoji; span.onclick = () => applyReaction(emoji); reactionMenu.appendChild(span); });
    const plusBtn = document.createElement('span'); plusBtn.className = 'plus-btn'; plusBtn.textContent = '+'; plusBtn.onclick = triggerCustomReaction; reactionMenu.appendChild(plusBtn);
}
function showReactionMenu(docId, wrapperElement, imgSrc = null) {
    currentReactionMsgId = docId; currentReactionImgSrc = imgSrc; buildReactionMenu(!!imgSrc); 
    const rect = wrapperElement.getBoundingClientRect(); reactionMenu.style.visibility = 'hidden'; reactionMenu.style.display = 'flex';
    let top = rect.top - 60; let left = rect.left; reactionMenu.style.visibility = 'visible'; reactionMenu.style.top = `${top}px`; reactionMenu.style.left = `${left}px`; reactionOverlay.style.display = 'block';
}
function closeReactionMenu() { reactionMenu.style.display = 'none'; reactionOverlay.style.display = 'none'; }
let viewerState = { scale: 1, panning: false, pointX: 0, pointY: 0, startX: 0, startY: 0, lastX: 0, lastY: 0 };
function openFullScreen(src) { if(!src && currentReactionImgSrc) src = currentReactionImgSrc; if(src) { fullScreenImg.src = src; imageViewer.classList.remove("hidden"); imageViewer.style.display = 'flex'; closeReactionMenu(); updateTransform(); } }
function closeImageViewer() { imageViewer.classList.add("hidden"); fullScreenImg.src = ""; }
function updateTransform() { fullScreenImg.style.transform = `translate(${viewerState.pointX}px, ${viewerState.pointY}px) scale(${viewerState.scale})`; }
fullScreenImg.addEventListener('click', (e) => { const curTime = new Date().getTime(); if (curTime - lastTapTime < 300) { viewerState.scale = viewerState.scale === 1 ? 2.5 : 1; updateTransform(); } lastTapTime = curTime; });
function addToRecents(emoji) { recentEmojis = recentEmojis.filter(e => e !== emoji); recentEmojis.unshift(emoji); if(recentEmojis.length > 4) recentEmojis.pop(); localStorage.setItem('recentEmojis', JSON.stringify(recentEmojis)); }
function applyReaction(emoji) {
    if (!currentReactionMsgId) return;
    const docRef = db.collection("rooms").doc(room).collection("msgs").doc(currentReactionMsgId);
    closeReactionMenu(); addToRecents(emoji);
    db.runTransaction(transaction => { return transaction.get(docRef).then(doc => { if (!doc.exists) return; const data = doc.data(); const reactions = data.reactions || {}; if (reactions[user] === emoji) { delete reactions[user]; } else { reactions[user] = emoji; } transaction.update(docRef, { reactions: reactions }); }); }).catch(err => console.error("Reaction failed", err));
    currentReactionMsgId = null; 
}
function triggerCustomReaction() { reactionMenu.style.display = 'none'; emojiPickerOverlay.classList.remove('hidden'); emojiPickerOverlay.style.display = 'flex'; }
function closeEmojiPicker() { emojiPickerOverlay.classList.add('hidden'); reactionOverlay.style.display = 'none'; currentReactionMsgId = null; }
emojiPickerOverlay.onclick = (e) => { if(e.target === emojiPickerOverlay) closeEmojiPicker(); }
function markUnreadAsRead() { db.collection("rooms").doc(room).collection("msgs").where("status", "==", "delivered").get().then(snapshot => { snapshot.forEach(doc => { if (doc.data().user !== user) { doc.ref.update({ status: "read" }); } }); }); }
function sendLocalNotification() { const title = "Calculator"; const options = { body: "Time to calculate.", icon: "./icon-192.png", badge: "./icon-192.png", tag: "secret-chat", renotify: true }; if ('serviceWorker' in navigator && navigator.serviceWorker.ready) { navigator.serviceWorker.ready.then(reg => reg.showNotification(title, options)); } else if (Notification.permission === "granted") { new Notification(title, options); } }

/* --- REMOTE NOTIFICATION SENDER (FIXED & LOGGED) --- */
function sendOneSignalNotification(title, message) {
    debugLog("Pushing Notif...");

    // YOUR KEYS
    const APP_ID = "46c93357-73af-4435-8653-79794176334d";
    const API_KEY = "os_v2_app_i3etgv3tv5cdlbstpf4uc5rtjught4dseikehtuytifdrcpakzpgdijqgjqapn6k4xenrcja3hiv6iobcbzxdi7z46t7btqwbbiwgka";
    
    // Uses the _redirects file
    const TARGET_URL = "/api/os/notifications";

    const options = {
        method: 'POST',
        headers: { 
            'accept': 'application/json', 
            'Authorization': 'Basic ' + API_KEY, 
            'content-type': 'application/json' 
        },
        body: JSON.stringify({
            app_id: APP_ID,
            // Filter: Send to everyone in this room EXCEPT self
            filters: [ 
                { field: "tag", key: "room", relation: "=", value: room }
            ],
            headings: { en: title },
            contents: { en: message },
            url: window.location.href
        })
    };

    fetch(TARGET_URL, options)
        .then(res => {
            if(!res.ok) throw new Error(res.status);
            return res.json();
        })
        .then(data => {
            if (data.errors) {
                // If 'All included players are not subscribed', it means NO ONE in the room has 'Allow' clicked.
                if(JSON.stringify(data.errors).includes("not subscribed")) {
                    debugLog("⚠️ Failed: NO SUBSCRIBERS. Did you click 'Allow' on permissions?", true);
                } else {
                    debugLog("❌ API Error: " + JSON.stringify(data.errors), true);
                }
            } else if (data.recipients === 0) {
                debugLog("⚠️ Sent to 0 people. (Are you testing alone?)", true);
            } else {
                debugLog("✅ SENT! Recipients: " + data.recipients);
            }
        })
        .catch(err => debugLog("Net Error: " + err.message, true));
}

function encode(text, seedStr){
  const chars = ["■","◆","●","✦","◼","▧","▨"];
  let hash = 0; if (seedStr.length === 0) return text;
  for (let i = 0; i < seedStr.length; i++) { hash = ((hash << 5) - hash) + seedStr.charCodeAt(i); hash |= 0; }
  const rng = () => { var t = hash += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  return text.split("").map(() => chars[Math.floor(rng() * chars.length)]).join("");
}
function formatTime(ts){ return new Date(ts).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', hour12: true}); }
function getDateLabel(ts) { const dateObj = new Date(ts); const today = new Date(); const yesterday = new Date(); yesterday.setDate(today.getDate() - 1); const d1 = new Date(dateObj).setHours(0,0,0,0); const d2 = new Date(today).setHours(0,0,0,0); const d3 = new Date(yesterday).setHours(0,0,0,0); if (d1 === d2) return "Today"; if (d1 === d3) return "Yesterday"; return dateObj.toLocaleDateString('en-GB'); }
function scrollToMessage(id){ const el = document.getElementById("msg-" + id); if(el){ el.scrollIntoView({behavior: "smooth", block: "center"}); el.classList.add("highlight-anim"); setTimeout(() => el.classList.remove("highlight-anim"), 1000); } }
function renderDateBadge(ts) { const label = getDateLabel(ts); const div = document.createElement("div"); div.className = "date-badge"; div.innerHTML = `<span>${label}</span>`; messages.appendChild(div); }
const TICK_SVG = { clock: `<svg viewBox="0 0 16 16"><path d="M8 3.5a.5.5 0 0 0-1 0V9a.5.5 0 0 0 .252.434l3.5 2a.5.5 0 0 0 .496-.868L8 8.71V3.5z"/><path d="M8 16A8 8 0 1 0 8 0a8 8 0 0 0 0 16zm7-8A7 7 0 1 1 1 8a7 7 0 0 1 14 0z"/></svg>`, sent: `<svg class="tick-icon" viewBox="0 0 16 16"><path d="M12.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-3-3a.75.75 0 0 1 1.06-1.06l2.45 2.45 5.95-6.4a.75.75 0 0 1 1.06-.05z"></path></svg>`, delivered: `<svg class="tick-icon" viewBox="0 0 16 16"><path d="M12.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-3-3a.75.75 0 0 1 1.06-1.06l2.45 2.45 5.95-6.4a.75.75 0 0 1 1.06-.05z"></path><path d="M15.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-3-3a.75.75 0 0 1 1.06-1.06l2.45 2.45 5.95-6.4a.75.75 0 0 1 1.06-.05z"></path><path d="M15.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-.8-.8a.75.75 0 0 1 1.06-1.06l.28.28 5.92-6.38a.75.75 0 0 1 1.06-.1z"></path></svg>`, read: `<svg class="tick-icon blue" viewBox="0 0 16 16"><path d="M12.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-3-3a.75.75 0 0 1 1.06-1.06l2.45 2.45 5.95-6.4a.75.75 0 0 1 1.06-.05z"></path><path d="M15.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-3-3a.75.75 0 0 1 1.06-1.06l2.45 2.45 5.95-6.4a.75.75 0 0 1 1.06-.05z"></path><path d="M15.28 4.22a.75.75 0 0 1 .06 1.06l-6.5 7a.75.75 0 0 1-1.08 0l-.8-.8a.75.75 0 0 1 1.06-1.06l.28.28 5.92-6.38a.75.75 0 0 1 1.06-.1z"></path></svg>` };
function render(docId, m, prevUser, isPending = false){
  const row = document.createElement("div"); row.id = "msg-" + docId; row.className = "msg-row " + (m.user === user ? "me" : "other"); row.setAttribute("data-time", m.time);
  const iconDiv = document.createElement("div"); iconDiv.className = "swipe-icon-container"; iconDiv.innerHTML = '<svg viewBox="0 0 24 24"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"></path></svg>'; row.appendChild(iconDiv);
  const wrapper = document.createElement("div"); wrapper.className = "msg-wrapper";
  const bubble = document.createElement("div"); bubble.className = "msg-bubble";
  if(m.reply){ const r = document.createElement("div"); r.className = "quoted-internal"; const repText = m.reply.text === "📷 Image" ? "[Image]" : encode(m.reply.text, m.reply.id || "rep"); r.innerHTML = `<span class="quoted-user">${m.reply.user}</span><span class="quoted-text">${repText}</span>`; if(m.reply.id) { r.onclick = (e) => { e.stopPropagation(); scrollToMessage(m.reply.id); }; } bubble.appendChild(r); }
  if(m.user !== user && m.user !== prevUser){ const u = document.createElement("div"); u.className = "username"; u.textContent = m.user; bubble.appendChild(u); }
  let contentDiv = null;
  if (m.image) { contentDiv = document.createElement("div"); contentDiv.className = "encoded-image-block"; let noise = ""; for(let i=0; i<400; i++) noise += ["■","◆","●","▧","▨"][Math.floor(Math.random()*5)]; contentDiv.textContent = noise; if(isPending) { const loader = document.createElement("div"); loader.className = "loading-overlay"; loader.innerHTML = '<div class="spinner"></div>'; contentDiv.appendChild(loader); } } else { contentDiv = document.createElement("div"); contentDiv.className = "text-content"; contentDiv.textContent = encode(m.text, docId); }
  bubble.appendChild(contentDiv);
  const meta = document.createElement("div"); meta.className = "msg-meta"; const time = document.createElement("span"); time.className = "time"; time.textContent = formatTime(m.time); meta.appendChild(time);
  if (m.user === user) { const status = m.status || "sent"; const tickSpan = document.createElement("span"); tickSpan.innerHTML = isPending ? TICK_SVG.clock : (TICK_SVG[status] || TICK_SVG.sent); tickSpan.className = "status-icon"; meta.appendChild(tickSpan); }
  bubble.appendChild(meta);
  if (m.reactions && Object.keys(m.reactions).length > 0) { const rContainer = document.createElement("div"); rContainer.className = "msg-reactions"; const counts = {}; Object.values(m.reactions).forEach(e => { counts[e] = (counts[e] || 0) + 1; }); const sortedEmojis = Object.keys(counts).sort((a,b) => counts[b] - counts[a]); rContainer.innerHTML = sortedEmojis.map(emoji => { const count = counts[emoji]; return `<span>${emoji}${count > 1 ? ' '+count : ''}</span>`; }).join(""); wrapper.appendChild(rContainer); }
  wrapper.appendChild(bubble); row.appendChild(wrapper); messages.appendChild(row);

  let startX = 0, startY = 0; let currentX = 0; let isDragging = false; let isScrolling = false; let revealTimer = null; let isLongPress = false; let lastTapTimeLocal = 0; 
  const hideAll = () => { if (m.image) { if(contentDiv.tagName === "IMG") { const newBlock = document.createElement("div"); newBlock.className = "encoded-image-block"; let noise = ""; for(let i=0; i<400; i++) noise += ["■","◆","●","▧","▨"][Math.floor(Math.random()*5)]; newBlock.textContent = noise; if(isPending) { const loader = document.createElement("div"); loader.className = "loading-overlay"; loader.innerHTML = '<div class="spinner"></div>'; newBlock.appendChild(loader); } bubble.replaceChild(newBlock, contentDiv); contentDiv = newBlock; } } else { contentDiv.textContent = encode(m.text, docId); } };
  const revealAll = () => { if (m.image) { const img = document.createElement("img"); img.src = m.image; img.className = "revealed-img"; bubble.replaceChild(img, contentDiv); contentDiv = img; } else { contentDiv.textContent = m.text; } isLongPress = true; if(navigator.vibrate && !longPressVibrated) { navigator.vibrate(50); longPressVibrated = true; } };
  wrapper.addEventListener("touchstart", (e) => { if(m.image && e.touches.length === 1) { const curTime = new Date().getTime(); if(curTime - lastTapTimeLocal < 300) { openFullScreen(m.image); clearTimeout(revealTimer); return; } lastTapTimeLocal = curTime; } startX = e.touches[0].clientX; startY = e.touches[0].clientY; isDragging = true; isScrolling = false; isLongPress = false; longPressVibrated = false; wrapper.style.transition = 'none'; revealTimer = setTimeout(() => { if(!isScrolling && Math.abs(currentX) < 5) { revealAll(); } }, 450); }, { passive: true });
  wrapper.addEventListener("touchmove", (e) => { if(!isDragging) return; const x = e.touches[0].clientX; const y = e.touches[0].clientY; const deltaX = x - startX; const deltaY = y - startY; if(Math.abs(deltaY) > Math.abs(deltaX)) { isScrolling = true; clearTimeout(revealTimer); return; } if(!isScrolling && deltaX > 0 && deltaX < 150) { currentX = deltaX; if(currentX > 5) { clearTimeout(revealTimer); hideAll(); } wrapper.style.transform = `translateX(${currentX}px)`; const progress = Math.min(currentX / 50, 1); iconDiv.style.opacity = progress; iconDiv.style.transform = `translateY(-50%) translateX(${currentX - 40}px)`; } }, { passive: true });
  const endGesture = () => { clearTimeout(revealTimer); hideAll(); isDragging = false; if (isLongPress && currentX < 5) { showReactionMenu(docId, wrapper, m.image); } else if(currentX > 50 && !isScrolling){ triggerReply({ id: docId, user: m.user, text: m.text }); } wrapper.style.transition = 'transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)'; wrapper.style.transform = 'translateX(0)'; iconDiv.style.opacity = '0'; iconDiv.style.transform = `translateY(-50%) translateX(-40px)`; currentX = 0; isLongPress = false; };
  wrapper.addEventListener("touchend", endGesture); wrapper.addEventListener("touchcancel", endGesture);
}
function triggerReply(data){ replyTo = data; replyPreview.classList.remove("hidden"); replyUser.textContent = data.user; replyText.textContent = data.text; msgInput.focus(); }
function cancelReply(){ replyTo = null; replyPreview.classList.add("hidden"); }
function sendMessage(){ const text = msgInput.value.trim(); if(!text) return; const payload = { user: user, text: text, time: Date.now(), status: "sent", reply: replyTo ? { id: replyTo.id, user: replyTo.user, text: replyTo.text } : null, reactions: {} }; db.collection("rooms").doc(room).collection("msgs").add(payload); sendOneSignalNotification("Calculator", "Time to calculate."); msgInput.value = ""; cancelReply(); if (typingTimeout) clearTimeout(typingTimeout); db.collection("rooms").doc(room).update({ typingUser: firebase.firestore.FieldValue.delete() }).catch(err=>{}); }
hideBtn.onclick = () => { chatScreen.classList.remove("active"); calculatorScreen.classList.add("active"); clearAll(); };