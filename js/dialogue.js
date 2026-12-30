/**
 * Role-aware Houchi Shoujo opponent reaction dialogue generator.
 */

const LINES = {
  武将: {
    tono: ['まずは一札、もらうぞ！', 'よし、堅実にいこう。', '勢いが出てきたな！'],
    emperor: ['帝のご加護、ありがたく頂戴する！', 'おおっ、堂々たる一札だ！'],
    himeSmall: ['姫が来てくれたか、悪くない！', 'いい流れだ、このまま押し切るぞ！'],
    himeBig: ['ははっ！場の札、全部いただきだ！', '天下取りの一撃だ！'],
    bozuEmpty: ['ふっ、手札が空で助かったな。', '坊主か…だがまだ無傷だ！'],
    bozuLoss: ['ぐぬっ…！坊主にやられたか！', '全部持っていかれた…次は取り返す！'],
    semimaru: ['なにっ、蝉丸だと！？全員やり直しだ！', 'うわぁ、総崩れだ！ここからが本番だぞ！'],
    win: ['見事な勝負だった。我が勝利だ！', 'ははっ、今日は運も味方したな！'],
    lose: ['むぅ、惜敗だ…もう一戦頼む！', '次は必ず勝ち取ってやる！'],
  },
  謀士: {
    tono: ['ふふ、悪くない引きですね。', '計算どおり…とは言いませんが、一枚獲得です。'],
    emperor: ['御位の高い札ですね。幸先が良いですわ。', 'なるほど、天が味方してくれましたか。'],
    himeSmall: ['あら、姫札。少し得をしましたね。', '運気は悪くないようです。'],
    himeBig: ['お見事でしょう？すべて回収させていただきます。', 'ふふ、溜まった札をいただく時が来ましたね。'],
    bozuEmpty: ['あら、ちょうど空の手で良かったこと。', '無傷で切り抜けられましたわ。'],
    bozuLoss: ['まあ…これは少々想定外ですわ。', '手痛い一撃。でも、まだ姫札は残っていますよ。'],
    semimaru: ['蝉丸…盤面が一気に振り出しですね。', 'ふふ、これは面白い展開になりましたわ。'],
    win: ['ふふ、勝ちは私のものですわ。', '良い対局でした。またお相手願いますね。'],
    lose: ['参りましたわ。お見事な運気です。', '次は流れを読み切って見せますね。'],
  },
  弓将: {
    tono: ['ナイス！まず1枚ゲット！', 'よしよし、いい感じの滑り出し！'],
    emperor: ['わぁ、帝の札だ！縁起いい〜！', 'かっこいい札、引いちゃった！'],
    himeSmall: ['やった！姫さま来てくれた！', 'ラッキー！これで一歩リード！'],
    himeBig: ['どっかーん！場の札ごっそりいただき！', '気持ちいい〜！大逆転だーっ！'],
    bozuEmpty: ['あっぶねー！手札ゼロでセーフ！', 'ふぅ…今の坊主、ノーダメージ！'],
    bozuLoss: ['ぎゃあああ！坊主引いちゃったー！', 'うそーん、全部没収なんてひどいよ〜！'],
    semimaru: ['せ、蝉丸だーーっ！みーんな没収！', 'わちゃー！全員ゼロからやり直しっ！'],
    win: ['やったー！一番乗りで勝利だよ！', 'えへへ、楽しかった！また遊ぼうね！'],
    lose: ['あ〜悔しい！次は負けないんだから！', 'もう一回！リベンジさせてー！'],
  },
  その他: {
    tono: ['いい札が来てくれました。', '一枚、大事にいただきますね。'],
    emperor: ['立派な帝の札ですね。', '尊い一札を授かりました。'],
    himeSmall: ['姫のご縁、嬉しいです。', '穏やかな追い風ですね。'],
    himeBig: ['たくさんの札、大切に頂きますね。', 'まさかの大豊作です！'],
    bozuEmpty: ['手札がなくて幸いでした。', '今は静かにやり過ごしましょう。'],
    bozuLoss: ['ああ…すべて場に還ってしまいました。', 'また次の姫札を待ちましょう。'],
    semimaru: ['蝉丸の音色…全員の札が場へ還りますね。', 'なんと波乱万丈な一首でしょう。'],
    win: ['良いご縁に恵まれて勝てました。', '楽しい時間をありがとうございました。'],
    lose: ['素晴らしい勝利でした。またぜひ。', '次は私も頑張りますね。'],
  },
};

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Generates an in-character speech line for an opponent reacting to a draw outcome.
 */
export function getOpponentReaction(character, action) {
  const job = character?.job ?? 'その他';
  const bucket = LINES[job] ?? LINES['その他'];

  switch (action.outcomeType) {
    case 'semimaru':
      return pick(bucket.semimaru);
    case 'bozu':
      return action.lostCount > 0 ? pick(bucket.bozuLoss) : pick(bucket.bozuEmpty);
    case 'hime':
      return action.fieldTaken >= 3 ? pick(bucket.himeBig) : pick(bucket.himeSmall);
    case 'emperor':
      return pick(bucket.emperor);
    default:
      return pick(bucket.tono);
  }
}

export function getEndReaction(character, didWin) {
  const job = character?.job ?? 'その他';
  const bucket = LINES[job] ?? LINES['その他'];
  return didWin ? pick(bucket.win) : pick(bucket.lose);
}
