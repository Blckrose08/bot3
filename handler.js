import "./settings.js";
import "./database.js";
import fs from "fs";
import path from "path";
import util from "util";
import { styleText } from "node:util";
import { exec } from "child_process";
import { fileURLToPath, pathToFileURL } from "url";
import { Graphics } from "@theresav/graphics";
export { Graphics };
import {
  generateWAMessage,
  areJidsSameUser,
  getContentType,
} from "@rosyn/whats";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const smsg = (conn, m, store) => {
  if (!m) return m;

  if (m.key) {
    m.id = m.key.id;
    m.isBaileys = m.id.startsWith("BAE5") && m.id.length === 16;
    m.chat = m.key.remoteJid;
    m.fromMe = m.key.fromMe;
    m.isGroup = m.chat.endsWith("@g.us");
    m.sender = conn.decodeJid(
      (m.fromMe && conn.user.id) ||
        m.participant ||
        m.key.participant ||
        m.chat ||
        "",
    );
    if (m.isGroup) m.participant = conn.decodeJid(m.key.participant) || "";
  }

  if (m.message) {
    m.mtype = getContentType(m.message);
    if (m.mtype === "protocolMessage" || m.mtype === "senderKeyDistributionMessage") return m;

    m.msg =
      m.mtype == "viewOnceMessage"
        ? m.message[m.mtype].message[getContentType(m.message[m.mtype].message)]
        : m.message[m.mtype];

    m.body =
      m.message.conversation ||
      m.msg?.caption ||
      m.msg?.text ||
      (m.mtype == "listResponseMessage" && m.msg?.singleSelectReply?.selectedRowId) ||
      (m.mtype == "buttonsResponseMessage" && m.msg?.selectedButtonId) ||
      "";

    m.quoted = m.msg?.contextInfo ? m.msg.contextInfo.quotedMessage : null;
    m.mentionedJid = m.msg?.contextInfo?.mentionedJid || [];

    if (m.quoted) {
      let type = Object.keys(m.quoted)[0];
      m.quoted = m.quoted[type];
      if (["productMessage"].includes(type)) {
        type = Object.keys(m.quoted)[0];
        m.quoted = m.quoted[type];
      }
      if (typeof m.quoted === "string") m.quoted = { text: m.quoted };
      m.quoted.mtype = type;
      m.quoted.id = m.msg.contextInfo.stanzaId;
      m.quoted.chat = m.msg.contextInfo.remoteJid || m.chat;
      m.quoted.isBaileys = m.quoted.id
        ? m.quoted.id.startsWith("BAE5") && m.quoted.id.length === 16
        : false;
      m.quoted.sender = conn.decodeJid(m.msg.contextInfo.participant);
      m.quoted.fromMe = m.quoted.sender === conn.decodeJid(conn.user.id);
      m.quoted.text =
        m.quoted.text ||
        m.quoted.caption ||
        m.quoted.conversation ||
        m.quoted.contentText ||
        m.quoted.selectedDisplayText ||
        m.quoted.title ||
        "";
      m.quoted.mentionedJid = m.msg.contextInfo?.mentionedJid || [];
      m.getQuotedObj = m.getQuotedMessage = async () => {
        if (!m.quoted.id) return false;
        const q = await store.loadMessage(m.chat, m.quoted.id, conn);
        return smsg(conn, q, store);
      };
      const vM = (m.quoted.fakeObj = JSON.parse(JSON.stringify(m)));
      m.quoted.delete = () => conn.sendMessage(m.quoted.chat, { delete: vM.key });
      m.quoted.copyNForward = (jid, forceForward = false, options = {}) =>
        conn.copyNForward(jid, vM, forceForward, options);
      m.quoted.download = () => conn.downloadMediaMessage(m.quoted);
    }
  }

  if (m.msg?.url) m.download = () => conn.downloadMediaMessage(m.msg);

  m.text =
    m.msg?.text ||
    m.msg?.caption ||
    m.message?.conversation ||
    m.msg?.contentText ||
    m.msg?.selectedDisplayText ||
    m.msg?.title ||
    "";

  m.reply = (text, chatId = m.chat, options = {}) =>
    Buffer.isBuffer(text)
      ? conn.sendMedia(chatId, text, "file", "", m, { ...options })
      : conn.sendText(chatId, text, m, { ...options });

  m.copy = () => smsg(conn, JSON.parse(JSON.stringify(m)), store);
  m.copyNForward = (jid = m.chat, forceForward = false, options = {}) =>
    conn.copyNForward(jid, m, forceForward, options);

  conn.appenTextMessage = async (text, chatUpdate) => {
    const messages = await generateWAMessage(
      m.chat,
      { text, mentions: m.mentionedJid },
      { userJid: conn.user.id, quoted: m.quoted && m.quoted.fakeObj },
    );
    messages.key.fromMe = areJidsSameUser(m.sender, conn.user.id);
    messages.key.id = m.key.id;
    messages.pushName = m.pushName;
    if (m.isGroup) messages.participant = m.sender;
    conn.ev.emit("messages.upsert", {
      ...chatUpdate,
      messages: [messages],
      type: "append",
    });
  };

  return m;
};

export const generateProfilePicture = async (buffer) => {
  const image = await Graphics.fromBuffer(buffer);
  const [w, h] = [image.width, image.height];
  if (w > h) image.resize(550, Math.round((550 * h) / w));
  else image.resize(Math.round((650 * w) / h), 650);
  return { img: await image.toBuffer("jpeg") };
};

export const resizeImage = async (buffer, width, height) => {
  try {
    const image = await Graphics.fromBuffer(buffer);
    return await image.resize(width, height).toBuffer("jpeg");
  } catch (error) {
    console.error("Gagal me-resize gambar:", error);
    return null;
  }
};

export const getRandom = (ext) => `${Math.floor(Math.random() * 10000)}${ext}`;

export const getBuffer = async (url, options = {}) => {
  try {
    const res = await fetch(url, {
      headers: {
        DNT: "1",
        "Upgrade-Insecure-Requests": "1",
      },
      ...options,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.arrayBuffer();
  } catch (e) {
    console.log(`Error: ${e}`);
  }
};

export const fetchJson = async (url, options) => {
  const response = await fetch(url, options);
  return response.json();
};

export const fetchText = async (url, options) => {
  const response = await fetch(url, options);
  return response.text();
};

export const getGroupAdmins = (participants) => {
  const admins = [];
  for (const i of participants) {
    if (i.admin) admins.push(i.id);
  }
  return admins;
};

export const runtime = (seconds) => {
  seconds = Number(seconds);
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const dDisplay = d > 0 ? d + (d == 1 ? " day, " : " days, ") : "";
  const hDisplay = h > 0 ? h + (h == 1 ? " hour, " : " hours, ") : "";
  const mDisplay = m > 0 ? m + (m == 1 ? " minute, " : " minutes, ") : "";
  const sDisplay = s > 0 ? s + (s == 1 ? " second" : " seconds") : "";
  return dDisplay + hDisplay + mDisplay + sDisplay;
};

export const removeEmojis = (string) => {
  const regex = /(?:[\u2700-\u27bf]|(?:\ud83c[\udde6-\uddff]){2}|[\ud800-\udbff][\udc00-\udfff]|[\u0023-\u0039]\ufe0f?\u20e3|\u3299|\u3297|\u303d|\u3030|\u24c2|\ud83c[\udd70-\udd71]|\ud83c[\udd7e-\udd7f]|\ud83c\udd8e|\ud83c[\udd91-\udd9a]|\ud83c[\udde6-\uddff]|\ud83c[\ude01-\ude02]|\ud83c\ude1a|\ud83c\ude2f|\ud83c[\ude32-\ude3a]|\ud83c[\ude50-\ude51]|\u203c|\u2049|[\u25aa-\u25ab]|\u25b6|\u25c0|[\u25fb-\u25fe]|\u00a9|\u00ae|\u2122|\u2139|\ud83c\udc04|[\u2600-\u26FF]|\u2b05|\u2b06|\u2b07|\u2b1b|\u2b1c|\u2b50|\u2b55|\u231a|\u231b|\u2328|\u23cf|[\u23e9-\u23f3]|[\u23f8-\u23fa]|\ud83c\udccf|\u2934|\u2935|[\u2190-\u21ff])/g;
  return string.replace(regex, "");
};

export const calculate_age = (dob) => {
  const diff_ms = Date.now() - dob.getTime();
  return Math.abs(new Date(diff_ms).getUTCFullYear() - 1970);
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const url = (text) =>
  text.match(
    /https?:\/\/(www\.)?[-a-zA-Z0-9@:%.+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%+.~#?&/=]*)/gi,
  );

export const makeid = (length) => {
  const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < length; i++) {
    result += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return result;
};

const pluginDir = path.resolve(__dirname, "./cmd");
const plugins = (global.__plugins ||= new Map());
const reloadTimers = new Map();

const collectFiles = (dir) => {
  const result = [];
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...collectFiles(full));
    else if (entry.isFile() && full.endsWith(".js")) result.push(full);
  }
  return result;
};

const loadPlugin = async (file) => {
  try {
    const mod = await import(`${pathToFileURL(file).href}?update=${Date.now()}`);
    const plugin = mod.default;
    if (typeof plugin !== "function") {
      plugins.delete(file);
      return;
    }
    plugin.filename = path.basename(file);
    plugins.set(file, plugin);
    console.log(styleText("greenBright", `[PLUGIN] Loaded: ${path.relative(pluginDir, file)}`));
  } catch (error) {
    plugins.delete(file);
    console.log(`Gagal memuat plugin di ${file}:`, error);
  }
};

const unloadPlugin = (file) => {
  if (plugins.delete(file)) {
    console.log(styleText("yellow", `[PLUGIN] Removed: ${path.relative(pluginDir, file)}`));
  }
};

export const pluginsLoader = async () => {
  plugins.clear();
  for (const file of collectFiles(pluginDir)) await loadPlugin(file);
  return [...plugins.values()];
};

const watchPlugins = () => {
  if (global.__pluginWatcher) return;
  if (!fs.existsSync(pluginDir)) return;
  global.__pluginWatcher = fs.watch(pluginDir, { recursive: true }, (event, filename) => {
    if (!filename || !filename.endsWith(".js")) return;
    const file = path.join(pluginDir, filename);
    clearTimeout(reloadTimers.get(file));
    reloadTimers.set(
      file,
      setTimeout(async () => {
        reloadTimers.delete(file);
        if (!fs.existsSync(file)) return unloadPlugin(file);
        await loadPlugin(file);
      }, 150),
    );
  });
};

if (plugins.size === 0) await pluginsLoader();
watchPlugins();

export const runPlugins = async (m, plug) => {
  const cmd = plug.command.toLowerCase();
  for (const plugin of plugins.values()) {
    if (!Array.isArray(plugin.command) || !plugin.command.includes(cmd)) continue;

    if (plugin.owner && !global.owner.includes(plug.sender.split("@")[0])) {
      await m.reply("Maaf, perintah ini hanya untuk Owner.");
      return true;
    }

    const user = global.getUser(plug.sender);
    const limitCost = plugin.limit || 0;
    if (user && user.limit < limitCost) {
      await m.reply(`*[ INFO LIMIT ]*\n> Limit anda: ${user.limit}\n> Dibutuhkan: ${limitCost}`);
      return true;
    }
    try {
      await plugin(m, plug);
      if (limitCost > 0 && user) {
        global.updateUser(plug.sender, { limit: user.limit - limitCost });
        console.log(`Mengurangi ${limitCost} limit dari ${plug.pushName}`);
      }
    } catch (error) {
      console.log(error);
    }
    return true;
  }
  return false;
};

let prefix = ".";
let mode = true;

export default async (conn, m) => {
  try {
    await loadDataBase(conn, m);
    const body = m.body || (m.mtype === "conversation" ? m.message.conversation : m.mtype === "extendedTextMessage" ? m.message.extendedTextMessage.text : "");
    const budy = typeof m.text === "string" ? m.text : "";
    const command = body.startsWith(prefix) ? body.replace(prefix, "").trim().split(/ +/).shift().toLowerCase() : "";
    const commands = command.replace(prefix, "");
    const args = body.trim().split(/ +/).slice(1);
    const q = args.join(" ");
    const quoted = m.quoted ? m.quoted : m;
    const message = m;
    const messageType = m.mtype;
    const messageKey = message.key;
    const pushName = m.pushName || "Undefined";
    const itsMe = m.key.fromMe;
    const chat = m.chat;
    const sender = m.sender;
    const userId = sender.split("@")[0];
    const isOwner = itsMe || (Array.isArray(global.owner) && global.owner.includes(userId));
    const reply = m.reply;
    const botNumber = conn.user?.id ? conn.user.id.split(":")[0] + "@s.whatsapp.net" : "";

    const isGroup = m.key.remoteJid.endsWith("@g.us");
    const groupMetadata = isGroup ? await conn.groupMetadata(chat) : "";
    const groupName = isGroup ? groupMetadata.subject : "";
    const groupId = isGroup ? groupMetadata.id : "";
    const groupMembers = isGroup ? groupMetadata.participants : "";
    const groupAdmins = isGroup ? getGroupAdmins(groupMembers) : "";
    const isBotGroupAdmins = groupAdmins.includes(botNumber) || false;
    const isGroupAdmins = groupAdmins.includes(sender);

    if (body.startsWith("$")) {
      if (!isOwner) return;
      const cmd = body.slice(1).trim();
      if (!cmd) return;
      await m.reply("_Executing..._");
      exec(cmd, async (err, stdout) => {
        if (err) return m.reply(`${err}`);
        if (stdout) {
          await m.reply(`${stdout}`);
        }
      });
      return;
    }

    if (body.startsWith("=>")) {
      if (!isOwner) return;
      const code = body.slice(2).trim();
      if (!code) return;
      try {
        const txtt = util.format(await eval(`(async()=>{ return ${code} })()`));
        await m.reply(txtt);
      } catch (e) {
        await m.reply(util.format(e));
      }
      return;
    }

    if (body.startsWith(">")) {
      if (!isOwner) return;
      const code = body.slice(1).trim();
      if (!code) return;
      try {
        const txtt = util.format(await eval(`(async()=>{ ${code} })()`));
        await m.reply(txtt);
      } catch (e) {
        await m.reply(util.format(e));
      }
      return;
    }

    if (!mode) {
      if (!m.key.fromMe) return;
    }

    if (m.message) {
      console.log(
        styleText("bgMagenta", " [===>] "),
        styleText("cyanBright", "Time: ") + styleText("greenBright", String(new Date())) + "\n",
        styleText("cyanBright", "Message: ") + styleText("greenBright", String(budy || m.mtype)) + "\n" +
        styleText("cyanBright", "From:"),
        styleText("greenBright", String(pushName)),
        styleText("yellow", "- " + m.sender) + "\n" +
        styleText("cyanBright", "Chat Type:"),
        styleText("greenBright", String(!m.isGroup ? "Private Chat" : "Group Chat - " + styleText("yellow", m.chat)))
      );
    }

    if (!body.startsWith(prefix)) {
      return;
    }

    const plug = { conn, command, quoted, fetchJson, budy, commands, args, q, message, messageType, messageKey, pushName, itsMe, chat, sender, userId, reply, botNumber, isGroup, groupMetadata, groupName, groupId, groupMembers, groupAdmins, isBotGroupAdmins, isGroupAdmins };

    await runPlugins(m, plug);
  } catch (err) {
    console.error(styleText("red", "[ERROR] handleMessage:"), err);
    m.reply(util.format(err));
  }
};

let file = fileURLToPath(import.meta.url);
fs.watchFile(file, () => {
  fs.unwatchFile(file);
  console.log(` ~> File updated: ${file}`);
  import(`${file}`);
});