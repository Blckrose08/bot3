import fs from "fs";
import path from "path";

let handler = async (m, { args, reply }) => {
  const filePathInput = args[0];

  if (!m.quoted || !m.quoted.text) {
    return reply("❗ Balas pesan yang berisi kode plugin baru.");
  }

  if (!filePathInput || !filePathInput.endsWith(".js")) {
    return reply("Contoh: .editplug test/testplugin.js");
  }

  const pluginPath = path.resolve("./cmd", filePathInput);

  try {
    if (!fs.existsSync(pluginPath)) {
      return reply("❌ Plugin tidak ditemukan di *cmd/* folder.");
    }

    fs.writeFileSync(pluginPath, m.quoted.text.trim());
    reply(`✅ Plugin *${filePathInput}* berhasil diedit.`);
  } catch (err) {
    console.error("❌ EditPlugin Error:", err);
    reply("❌ Gagal mengedit plugin. Cek log dan izin file sistem.");
  }
};

handler.help = ["editplug"];
handler.tags = ["owner"];
handler.command = ["editplug"];
handler.owner = true;

export default handler;