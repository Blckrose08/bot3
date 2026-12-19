import fs from 'fs';

let handler = async (m, { conn }) => {
    const username = m.pushName || "User";
    const groups = {};

    for (const plugin of global.__plugins.values()) {
        if (!Array.isArray(plugin.command) || plugin.hidden) continue;
        const names = Array.isArray(plugin.help) && plugin.help.length ? plugin.help : [plugin.command[0]];
        const tag = plugin.owner ? "OWNER" : String(plugin.tags?.[0] || "OTHER").toUpperCase();
        if (!groups[tag]) groups[tag] = new Set();
        for (const n of names) groups[tag].add(n);
    }

    const rank = (t) => (t === "MAIN" ? 0 : t === "OWNER" ? 2 : t === "OTHER" ? 1 : 0.5);
    const tags = Object.keys(groups).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

    let caption = `Halo, *${username}.*\n`;
    for (const tag of tags) {
        caption += `\n*[ ${tag} ]*\n`;
        caption += [...groups[tag]].sort().map((n) => `• .${n}`).join("\n");
        caption += "\n";
    }

    await conn.sendMessage(m.chat, {
        image: fs.readFileSync('./thumbnail/image.jpg'),
        caption: caption.trim(),
        mimetype: "image/jpeg"
    }, { quoted: m });
};

handler.help = ['menu'];
handler.tags = ['main'];
handler.command = ["menu"];

export default handler;