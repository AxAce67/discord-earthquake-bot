import { EmbedBuilder } from "discord.js";

export function buildHelpEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle("地震通知 bot の使い方")
    .setColor(0x1c7ed6)
    .setDescription("地震や津波の情報を、1つの出来事につき1通で知らせ、続報が届くたびに更新します。")
    .addFields(
      {
        name: "はじめかた",
        value: [
          "1. 通知したいチャンネルで `/quake setup` を実行",
          "2. `/quake settings` で震度や地域を選ぶ",
          "3. `/quake test` で届くか確認"
        ].join("\n")
      },
      {
        name: "コマンド",
        value: [
          "`/quake latest`　最近の地震を見る",
          "`/quake status`　今の設定を見る",
          "`/quake settings`　設定を変える（要「サーバー管理」権限）",
          "`/quake disable`　通知を止める（要「サーバー管理」権限）"
        ].join("\n")
      },
      {
        name: "届く情報",
        value: [
          "**揺れの検知**　利用者の報告による未確認の情報。誤検知もあります",
          "**緊急地震速報（警報）**　強い揺れが予想されるとき",
          "**地震情報**　気象庁の発表。震度、震源、津波の有無",
          "**津波**　警報と注意報の発表から解除まで"
        ].join("\n")
      },
      {
        name: "ご注意",
        value: "非公式の bot です。遅れ、誤り、欠落がありえます。避難などの判断には、必ず気象庁などの公式情報を確認してください。"
      }
    );
}
