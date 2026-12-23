// Fade an LED with PWM, smoothed by RC
int level = 0;
int step = 5;
void setup() { pinMode(9, OUTPUT); }
void loop() {
  analogWrite(9, level);
  level = level + step;
  if (level <= 0 || level >= 255) step = -step;
  delay(30);
}
