require('dotenv').config();
const express = require('express');
const nodemailer = require('nodemailer');
const path = require('path');
const fs = require('fs').promises;
const fsSync = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, 'data');
const BOOKINGS_FILE = path.join(DATA_DIR, 'bookings.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ensure data dir exists
if(!fsSync.existsSync(DATA_DIR)) fsSync.mkdirSync(DATA_DIR);
if(!fsSync.existsSync(BOOKINGS_FILE)) fsSync.writeFileSync(BOOKINGS_FILE, '[]');

function escapeHtml(s=''){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

async function readBookings(){ try{ const t = await fs.readFile(BOOKINGS_FILE,'utf8'); return JSON.parse(t||'[]'); }catch(e){return[];} }
async function writeBookings(list){ await fs.writeFile(BOOKINGS_FILE, JSON.stringify(list,null,2),'utf8'); }

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});

transporter.verify().then(()=>console.log('SMTP ready')).catch(err=>console.warn('SMTP verify failed:', err.message||err));

app.post('/api/book-ticket', async (req,res)=>{
  try{
    const { customerName, customerEmail, movieTitle, showTime, seats, timestamp } = req.body || {};
    if(!customerName||!customerEmail||!movieTitle||!seats||!Array.isArray(seats)||seats.length===0) return res.status(400).json({error:'Missing fields'});

    const ticketId = 'TICKET-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const booking = { ticketId, customerName, customerEmail, movieTitle, showTime: showTime||'--', seats, timestamp: timestamp||new Date().toISOString() };
    const list = await readBookings();
    list.push(booking);
    await writeBookings(list);

    const base = process.env.BASE_URL || ('http://localhost:' + PORT);
    const ticketURL = base + '/ticket/' + ticketId;
    const html = `<div style="font-family:Arial;color:#111">
      <h2 style="color:#ff6b6b">Cinema Prime — Booking Confirmed</h2>
      <p>Hi <strong>${escapeHtml(customerName)}</strong>, your booking is confirmed.</p>
      <p><strong>Booking ID:</strong> ${ticketId}</p>
      <p><strong>Movie:</strong> ${escapeHtml(movieTitle)}</p>
      <p><strong>Seats:</strong> ${seats.map(s=>escapeHtml(s)).join(', ')}</p>
      <p>Open your e-ticket: <a href="${ticketURL}">${ticketURL}</a></p>
      <p><img src="https://chart.googleapis.com/chart?cht=qr&chs=220x220&chl=${encodeURIComponent(ticketURL)}" alt="QR"></p>
    </div>`;

    const mailCustomer = { from: process.env.FROM_EMAIL||process.env.SMTP_USER, to: customerEmail, subject: `Your Cinema Prime Ticket — ${movieTitle} (${ticketId})`, html };
    const mailAdmin = { from: process.env.FROM_EMAIL||process.env.SMTP_USER, to: process.env.TO_EMAIL, subject: `New Booking: ${movieTitle} (${ticketId})`, html: `<p>New booking by ${escapeHtml(customerName)} (${escapeHtml(customerEmail)}). Seats: ${seats.map(s=>escapeHtml(s)).join(', ')}</p><p>Ticket: <a href="${ticketURL}">${ticketURL}</a></p>` };

    const [custInfo, adminInfo] = await Promise.all([ transporter.sendMail(mailCustomer), transporter.sendMail(mailAdmin) ]);
    return res.json({ success:true, ticketId, ticketURL, custInfo: custInfo.response, adminInfo: adminInfo.response });
  }catch(err){
    console.error('booking err', err);
    return res.status(500).json({ error:'Failed to book' });
  }
});

app.get('/ticket/:id', async (req,res)=>{
  const id = req.params.id;
  const list = await readBookings();
  const b = list.find(x=>x.ticketId===id);
  if(!b) return res.status(404).send('<h2>Ticket not found</h2>');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Ticket ${escapeHtml(id)}</title>
  <style>body{font-family:Arial;background:#071026;color:#eaf4ff;padding:30px}.box{background:#071a30;padding:20px;border-radius:10px;max-width:640px;margin:auto}</style></head><body>
  <div class="box"><h2>Cinema Prime — Ticket</h2>
    <p><strong>Booking ID:</strong> ${escapeHtml(b.ticketId)}</p>
    <p><strong>Name:</strong> ${escapeHtml(b.customerName)} — ${escapeHtml(b.customerEmail)}</p>
    <p><strong>Movie:</strong> ${escapeHtml(b.movieTitle)}</p>
    <p><strong>Show:</strong> ${escapeHtml(b.showTime)}</p>
    <p><strong>Seats:</strong> ${b.seats.map(s=>escapeHtml(s)).join(', ')}</p>
    <p><img src="https://chart.googleapis.com/chart?cht=qr&chs=220x220&chl=${encodeURIComponent((process.env.BASE_URL||('http://localhost:'+PORT)) + '/ticket/' + b.ticketId)}" alt="QR"></p>
  </div></body></html>`;
  res.send(html);
});

app.listen(PORT, ()=>console.log(`Server running on http://localhost:${PORT}`));
