// Count 0..9 on a 7-seg (segments a..g = D2..D8)
int patterns[10] = {63, 6, 91, 79, 102, 109, 125, 7, 127, 111};
void setup() {
  for (int p = 2; p <= 8; p = p + 1) pinMode(p, OUTPUT);
}
void loop() {
  for (int d = 0; d < 10; d = d + 1) {
    for (int s = 0; s < 7; s = s + 1) {
      int on = (patterns[d] >> s) & 1;
      digitalWrite(2 + s, on);
    }
    delay(600);
  }
}
