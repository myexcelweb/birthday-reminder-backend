const express = require('express');
const admin = require('firebase-admin');
const cron = require('node-cron');
const cors = require('cors');

// =============================================================================
// FIREBASE INITIALIZATION (Updated for Deployment)
// =============================================================================
let serviceAccount;

try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    // 1. PRODUCTION: Load from Environment Variable (Koyeb Secret)
    // This is the secure way. Paste the contents of serviceAccount.json 
    // into a Koyeb Secret named 'FIREBASE_SERVICE_ACCOUNT'
    console.log("🔐 Loading credentials from Environment Variable...");
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  } else {
    // 2. DEVELOPMENT: Load from local file
    // Fallback for when running on your computer
    console.log("📂 Loading credentials from local file...");
    serviceAccount = require('./serviceAccount.json');
  }
} catch (error) {
  console.error("❌ Error loading Firebase credentials:", error.message);
  process.exit(1); // Stop server if we can't login
}

const app = express();
app.use(express.json());
app.use(cors());

// Initialize Firebase Admin
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

// 🟢 Ping Route (Used by UptimeRobot to keep server awake)
app.get('/ping', (req, res) => {
  console.log('🏓 Ping received!');
  res.send('pong');
});

// =============================================================================
// API ROUTES (Backups - Frontend mostly uses direct Firestore)
// =============================================================================

// 1. ADD BIRTHDAY
app.post('/add-birthday', async (req, res) => {
  try {
    const { name, date, time, repeat, token, uid } = req.body;
    await db.collection('birthdays').add({
      name,
      date,
      time: time || "09:00",
      repeat: repeat || "yearly",
      token,
      uid,
      lastSent: ""
    });
    res.send({ success: true });
  } catch (e) { res.status(500).send(e.message); }
});

// 2. GET LIST
app.get('/birthdays/:uid', async (req, res) => {
  try {
    const snapshot = await db.collection('birthdays').where('uid', '==', req.params.uid).get();
    res.send(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  } catch (e) { res.status(500).send(e.message); }
});

// 3. DELETE
app.delete('/birthdays/:id', async (req, res) => {
  try {
    await db.collection('birthdays').doc(req.params.id).delete();
    res.send({ success: true });
  } catch (e) { res.status(500).send(e.message); }
});

// =============================================================================
// 🇮🇳 INDIA TIME SCHEDULER (The Heart of the App)
// =============================================================================
cron.schedule('* * * * *', async () => {
  try {
    // 1. Get Current Time in INDIA (Asia/Kolkata)
    const now = new Date();
    const indiaTime = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    
    // Format: "14:30" (HH:MM)
    const currentHM = indiaTime.getHours().toString().padStart(2, '0') + ':' + 
                      indiaTime.getMinutes().toString().padStart(2, '0');
    
    // Format: "2025-12-30"
    const year = indiaTime.getFullYear();
    const month = (indiaTime.getMonth() + 1).toString().padStart(2, '0');
    const day = indiaTime.getDate().toString().padStart(2, '0');
    const todayFull = `${year}-${month}-${day}`;
    
    // Format: "12-30" (For yearly checks)
    const currentMonthDay = `${month}-${day}`;
    const currentWeekday = indiaTime.getDay(); // 0 (Sun) - 6 (Sat)

    console.log(`⏰ Checking India Time: ${currentHM} (Date: ${todayFull})`);

    // ⚡ OPTIMIZATION: Only fetch documents scheduled for THIS minute
    const snapshot = await db.collection('birthdays')
      .where('time', '==', currentHM)
      .get();
    
    if (snapshot.empty) return; // No reminders for this specific minute

    // Process matching documents
    const updates = [];
    
    snapshot.forEach((doc) => {
      const data = doc.data();
      const { name, date, repeat, token, lastSent } = data;

      // Anti-Duplicate Check (If already sent today, skip)
      if (lastSent === todayFull) return;

      // Check Repeat Logic
      let shouldSend = false;
      const storedDate = new Date(date);
      const storedMonthDay = date.slice(5, 10); // "12-30"

      if (repeat === 'once' && date === todayFull) shouldSend = true;
      else if (repeat === 'weekly' && storedDate.getDay() === currentWeekday) shouldSend = true;
      else if (repeat === 'monthly' && storedDate.getDate() === parseInt(day)) shouldSend = true;
      else if (repeat === 'yearly' && storedMonthDay === currentMonthDay) shouldSend = true;

      // Send Push & Queue Database Update
      if (shouldSend) {
        console.log(`🚀 Sending Push to ${name}`);
        sendPush(token, `🔔 ${name}`, `It is time!`);
        
        // Update 'lastSent' to prevent double sending
        updates.push(db.collection('birthdays').doc(doc.id).update({ lastSent: todayFull }));
      }
    });

    await Promise.all(updates);

  } catch (error) {
    console.error("Critical Cron Error:", error);
  }
});

// =============================================================================
// PUSH NOTIFICATION LOGIC (WhatsApp Style)
// =============================================================================
const sendPush = (token, title, body) => {
  if (!token) return;

  const message = {
    notification: { title, body },
    token: token,
    // 🌐 Web/PWA Configuration
    webpush: {
      fcmOptions: {
        link: "/" 
      },
      notification: {
        icon: '/icon.png',
        requireInteraction: true
      }
    },
    // 📱 Android Configuration
    android: {
      priority: "high",
      notification: {
        channelId: "birthday_channel",
        priority: "high",
        defaultSound: true,
        visibility: "public"
      }
    }
  };

  admin.messaging().send(message)
    .then(() => console.log('✅ Notification sent successfully'))
    .catch((err) => {
      console.error('❌ Notification failed:', err.message);
    });
};

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🔥 Backend (India Time) Ready on Port ${PORT}`));