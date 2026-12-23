// Count button presses on D2 (INPUT_PULLUP)
int count = 0;
int last = HIGH;
void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  int now = digitalRead(2);
  if (last == HIGH && now == LOW) {
    count = count + 1;
    Serial.print("press #");
    Serial.println(count);
    digitalWrite(13, HIGH);
  }
  if (now == HIGH) digitalWrite(13, LOW);
  last = now;
  delay(5);
}
