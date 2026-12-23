// A little scale on the passive piezo (D8)
void setup() { pinMode(8, OUTPUT); }
void loop() {
  tone(8, 262); delay(300);
  tone(8, 330); delay(300);
  tone(8, 392); delay(300);
  tone(8, 523); delay(500);
  noTone(8); delay(600);
}
