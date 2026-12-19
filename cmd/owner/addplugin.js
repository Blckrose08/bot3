import fs from "fs";
import path from "path";

let handler = async (m, { args, reply }) => {
  const filePathInput = args[0];

  if (!m.quoted || !m.quoted.text) {
    return reply("❗ Balas pesan yang berisi kode plugin.");
  }

  if (!filePathInput || !filePathInput.endsWith(".js")) {
    return reply("Contoh: .addplug group/kick.js");
  }

  const pluginPath = path.resolve("./cmd", filePathInput);
  const folder = path.dirname(pluginPath);

  try {
    if (!fs.existsSync(folder)) {
      fs.mkdirSync(folder, { recursive: true });
    }

    fs.writeFileSync(pluginPath, m.quoted.text.trim());
    reply(`✅ Plugin berhasil ditambahkan ke *${filePathInput}*`);
  } catch (err) {
    console.error("AddPlugin Error:", err);
    reply("❌ Gagal menambahkan plugin. Cek log dan izin file sistem.");
  }
};

handler.help = ["addplug"];
handler.tags = ["owner"];
handler.command = ["addplug"];

export default handler;