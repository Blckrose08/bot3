
import { createRequire } from "node:module";
if (typeof globalThis.require !== "function") {
  globalThis.require = createRequire(import.meta.url);
}

const origEmitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => {
  const msg = typeof warning === "string" ? warning : warning?.message || "";
  if (msg.includes("WebSocket over HTTP2")) return;
  return origEmitWarning.call(process, warning, ...args);
};

import makeWASocket, {
  useMultiFileAuthState,
  jidDecode,
  getContentType,
  DisconnectReason,
  Browsers,
  downloadContentFromMessage,
} from "@rosyn/whats";
import path from "node:path";
import readline from "node:readline";
import { styleText } from "node:util";
import fs from "node:fs";
import handleMessage, { runPlugins, smsg } from './handler.js';
import { fileURLToPath } from 'node:url';

global.mode = true;
global.sessionName = "session";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const question = (text) => new Promise((resolve) => rl.question(text, resolve));

const msgRetryCounterCache = new Map();


const extFromBuffer = (buf) => {
  const h = buf.subarray(0, 12);
  const txt = h.toString('latin1');
  if (h[0] === 0xff && h[1] === 0xd8) return 'jpg';
  if (h[0] === 0x89 && h[1] === 0x50) return 'png';
  if (txt.startsWith('GIF8')) return 'gif';
  if (txt.startsWith('RIFF') && txt.slice(8, 12) === 'WEBP') return 'webp';
  if (txt.startsWith('RIFF') && txt.slice(8, 12) === 'WAVE') return 'wav';
  if (txt.slice(4, 8) === 'ftyp') return 'mp4';
  if (h[0] === 0x1a && h[1] === 0x45) return 'webm';
  if (txt.startsWith('ID3') || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0)) return 'mp3';
  if (txt.startsWith('OggS')) return 'ogg';
  if (txt.startsWith('%PDF')) return 'pdf';
  if (h[0] === 0x50 && h[1] === 0x4b) return 'zip';
  return 'bin';
};

const getBuffer = async (url, options = {}) => {
  try {
    const res = await fetch(url, {
      headers: {
        'DNT': '1',
        'Upgrade-Insecure-Request': '1'
      },
      ...options,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.log(`Error : ${e}`);
    return null;
  }
};

const downloadMediaBuffer = async (message) => {
  const quoted = message.msg || message;
  const mime = quoted.mimetype || '';

  const messageType = message.mtype
    ? message.mtype.replace(/Message/gi, '')
    : mime.split('/')[0];

  const stream = await downloadContentFromMessage(
    quoted,
    messageType
  );

  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

async function startServer() {
  const child = async () => {
    process.on("unhandledRejection", (err) => console.error(err));

    const { state, saveCreds } = await useMultiFileAuthState(
      "./" + global.sessionName
    );

    const conn = makeWASocket({
      printQRInTerminal: false,
      browser: ["Linux", "Chrome", "20.0.00"],
      auth: state,
      msgRetryCounterCache,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 0,
      keepAliveIntervalMs: 10000,
      emitOwnEvents: true,
      fireInitQueries: true,
      generateHighQualityLinkPreview: true,
      syncFullHistory: true,
      markOnlineOnConnect: true,
    });

    global.conn = conn;

    conn.ev.on("creds.update", saveCreds);

    if (!conn.authState.creds.registered) {
      console.log(styleText('cyan', "Please type your WhatsApp number"));

      let phoneNumber = await question(
        `${styleText('cyan', "Number")}: `
      );

      phoneNumber = phoneNumber.replace(/[^0-9]/g, "");

      setTimeout(async () => {
        try {
          let code = await conn.requestPairingCode(phoneNumber);
          code = code?.match(/.{1,4}/g)?.join("-") || code;

          console.log(styleText('cyan', "Your Pairing Code"));
          console.log(`${styleText('cyan', "Code")}: ${code}`);
        } catch (err) {
          console.error(err);
        }
      }, 3000);

      rl.close();
    }

    conn.ev.on("messages.upsert", async (chatUpdate) => {
      try {
        let m = chatUpdate.messages[0];

        if (!m?.message) return;

        if (m.message?.ephemeralMessage) {
          m.message = m.message.ephemeralMessage.message;
        }

        if (m.key && m.key.remoteJid === "status@broadcast") return;

        if (!conn.public && !m.key.fromMe && chatUpdate.type === "notify")
          return;

        if (m.key.id.startsWith("BAE5") && m.key.id.length === 16)
          return;

        m = smsg(conn, m);

        await handleMessage(conn, m, chatUpdate);
      } catch (err) {
        console.error(
          styleText('red', '[ERROR] Gagal memproses pesan:'),
          err
        );
      }
    });

    conn.decodeJid = (jid) => {
      if (!jid) return jid;

      if (/:\d+@/gi.test(jid)) {
        const decode = jidDecode(jid) || {};

        return (
          (decode.user && decode.server &&
            decode.user + "@" + decode.server) ||
          jid
        );
      }

      return jid;
    };

    conn.public = global.mode;
    conn.serializeM = (m) => smsg(conn, m);

    conn.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect } = update;

      if (connection === "close") {
        const reason = lastDisconnect?.error?.output?.statusCode;

        console.log(
          'Koneksi terputus dengan alasan:',
          DisconnectReason[reason]
        );

        if (reason === DisconnectReason.loggedOut) {
          console.log("Sesi invalid, hapus folder session dan scan ulang");
          process.exit();
        } else {
          console.log("Koneksi terputus, mencoba reconnect...");
          child();
        }
      } else if (connection === "open") {
        console.log(
          styleText('black', styleText('bgWhite', "Berhasil Terhubung"))
        );
      }
    });

    conn.downloadAndSaveMediaMessage = async (
      message,
      filename,
      attachExtension = true
    ) => {
      const buffer = await downloadMediaBuffer(message);

      const trueFileName = attachExtension
        ? `${filename}.${extFromBuffer(buffer)}`
        : filename;

      fs.writeFileSync(trueFileName, buffer);

      return trueFileName;
    };

    conn.downloadMediaMessage = async (message) => {
      return await downloadMediaBuffer(message);
    };

    conn.sendText = (jid, teks, quoted = "", options) => {
      return conn.sendMessage(
        jid,
        {
          text: teks,
          ...options,
        },
        {
          quoted,
          ...options,
        }
      );
    };

    conn.sendImage = async (
      jid,
      path,
      caption = "",
      quoted = "",
      options
    ) => {
      const buffer = Buffer.isBuffer(path)
        ? path
        : typeof path === 'string' && /^data:.*?\/.*?;base64,/i.test(path)
          ? Buffer.from(path.split(',')[1], 'base64')
          : typeof path === 'string' && /^https?:\/\//.test(path)
            ? await getBuffer(path)
            : typeof path === 'string' && fs.existsSync(path)
              ? fs.readFileSync(path)
              : Buffer.alloc(0);

      if (!buffer) throw new Error('Failed to load image');

      return await conn.sendMessage(
        jid,
        {
          image: buffer,
          caption,
          jpegThumbnail: "",
          ...options,
        },
        {
          quoted,
        }
      );
    };

    conn.sendVideo = async (
      jid,
      path,
      caption = "",
      quoted = "",
      gif = false,
      options
    ) => {
      const buffer = Buffer.isBuffer(path)
        ? path
        : typeof path === 'string' && /^data:.*?\/.*?;base64,/i.test(path)
          ? Buffer.from(path.split(',')[1], 'base64')
          : typeof path === 'string' && /^https?:\/\//.test(path)
            ? await getBuffer(path)
            : typeof path === 'string' && fs.existsSync(path)
              ? fs.readFileSync(path)
              : Buffer.alloc(0);

      if (!buffer) throw new Error('Failed to load video');

      return await conn.sendMessage(
        jid,
        {
          video: buffer,
          caption,
          gifPlayback: gif,
          jpegThumbnail: "",
          ...options,
        },
        {
          quoted,
        }
      );
    };

    conn.sendAudio = async (
      jid,
      path,
      quoted = "",
      ptt = false,
      options
    ) => {
      const buffer = Buffer.isBuffer(path)
        ? path
        : typeof path === 'string' && /^data:.*?\/.*?;base64,/i.test(path)
          ? Buffer.from(path.split(',')[1], 'base64')
          : typeof path === 'string' && /^https?:\/\//.test(path)
            ? await getBuffer(path)
            : typeof path === 'string' && fs.existsSync(path)
              ? fs.readFileSync(path)
              : Buffer.alloc(0);

      if (!buffer) throw new Error('Failed to load audio');

      return await conn.sendMessage(
        jid,
        {
          audio: buffer,
          ptt,
          ...options,
        },
        {
          quoted,
        }
      );
    };

    return conn;
  };

  child().catch((err) => console.log(err));
}

startServer();

const file = fileURLToPath(import.meta.url);

fs.watchFile(file, () => {
  fs.unwatchFile(file);
  console.log(`File updated: ${file}`);
  import(`${file}`);
});
