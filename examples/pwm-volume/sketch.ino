// Siren through a speaker; pot = volume
void setup() { pinMode(9, OUTPUT); }
void loop() {
  for (int f = 400; f < 1200; f = f + 40) {
    tone(9, f);
    delay(40);
  }
  for (int f = 1200; f > 400; f = f - 40) {
    tone(9, f);
    delay(40);
  }
}
