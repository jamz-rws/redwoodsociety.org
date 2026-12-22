/**
 * Common passwords of 10 characters or more, lowercase, letters and digits
 * only. Shorter ones fail the length rule, and one short piece repeated has its
 * own rule, so neither is here.
 */
export const commonPasswords: ReadonlySet<string> = new Set(
  `
  1234567890 12345678901 123456789012 1234567890123 12345678901234
  0123456789 0987654321 9876543210 1122334455
  1q2w3e4r5t 1q2w3e4r5t6y 1q2w3e4r5t6y7u 1qaz2wsx3edc qazwsxedcrfv
  qwertyuiop qwertyuiop1 qwertyuiop12 qwertyuiop123 qwertyuiop1234
  qwerty1234 qwerty12345 qwerty123456 qwerty1234567 qwerty12345678
  asdfghjkl123 zxcvbnm1234 abcdefghij abcdefghijk abcdefghijkl abcdefghijklm
  abcdefghijklmn abc1234567 abc12345678 abc123456789 abc1234567890 a1b2c3d4e5
  password12 password123 password1234 password12345 password123456 passw0rd123
  mypassword mypassword1 mypassword12 mypassword123 newpassword testpassword
  securepassword strongpassword secretpassword supersecret changeme12
  changeme123 changeme1234 letmein123 letmein1234 welcome123 welcome1234
  admin12345 admin123456 administrator iloveyou12 iloveyou123 iloveyou1234
  secret1234 test123456 redwoodsociety redwood123 redwood1234 redwood12345
  redwood2026 redwoodorg
  123456789012345 1234567890123456 12345678901234567 123456789012345678
  1234567890123456789 12345678910111213 1234567891011121314 123456789101112
  123456789987654321 1234567890987654321 1234567887654321 098765432112345
  987654321123456789 111222333444555 112233445566778899 11223344556677
  1q2w3e4r5t6y7u8i 1q2w3e4r5t6y7u8i9o 1q2w3e4r5t6y7u8i9o0p 1qaz2wsx3edc4rfv
  1qaz2wsx3edc4rfv5tgb 1qazxsw23edcvfr4 zaq12wsxcde34rfv qazwsxedcrfvtgb
  qazwsxedcrfvtgbyhnujm qwertyuiopasdfg qwertyuiopasdfgh qwertyuiopasdfghjkl
  qwertyuiopasdfghjklzxcvbnm qwertyuiop12345 qwertyuiop123456 qwertyuiop1234567890
  1234567890qwertyuiop qwertyuiop0987654321 asdfghjklqwertyuiop asdfghjklzxcvbnm
  zxcvbnmasdfghjkl zxcvbnmasdfghjklqwertyuiop mnbvcxzlkjhgfdsapoiuytrewq
  poiuytrewqasdfgh qwerty1234567890 qwerty123456789 qwertyqwerty1234 qweasdzxc123456
  abcdefghijklmno abcdefghijklmnop abcdefghijklmnopqrstuvwxyz abcdefg12345678
  abcdefgh12345678 abc123456789012 a1b2c3d4e5f6g7h8 a1234567890123456
  password1234567 password12345678 password123456789 password1234567890
  passwordpassword1 passwordpassword123 mypasswordispassword thisismypassword
  thisisapassword thisismypassword1 thisisnotapassword thisisasecurepassword
  thisisastrongpassword mysecretpassword mysupersecretpassword supersecretpassword
  averysecurepassword averystrongpassword averylongpassword averylongpassword123
  alongpassword123 longpassword1234 securepassword123 strongpassword123
  secretpassword123 newpassword12345 changeme12345678 changethispassword
  pleasechangeme123 pleaseletmein123 letmeinletmein123 administrator123
  administrator1234 adminadminadmin1 adminpassword123 welcomewelcome1
  welcome123456789 iforgotmypassword idontknowmypassword ihatepasswords123
  whatismypassword nopasswordneeded correcthorsebattery correcthorsebatterystaple
  iloveyouiloveyou iloveyousomuch iloveyousomuch1 iloveyouforever iloveyouforever1
  iloveyou12345678 iloveyou123456789 jesuschristislord jesusismysavior
  ilovejesuschrist godblessamerica godblessamerica1 thequickbrownfox
  thequickbrownfoxjumps tobeornottobe123 maytheforcebewithyou letthemusicplay
  onceuponatimeinthewest testtesttesttest1 testpassword1234 redwoodsociety1
  redwoodsociety123 redwoodsociety2026 redwoodsocietyorg theredwoodsociety
  theredwoodsociety1 californiaredwood californiaredwoods
  `
    .trim()
    .split(/\s+/)
);
