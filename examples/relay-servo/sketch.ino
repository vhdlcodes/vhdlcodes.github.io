// Relay on D7 (via transistor), servo on D9
Servo arm;
void setup() {
  pinMode(7, OUTPUT);
  arm.attach(9);
  Serial.begin(9600);
}
void loop() {
  digitalWrite(7, HIGH);
  arm.write(20);
  Serial.println("relay ON, arm 20");
  delay(1200);
  digitalWrite(7, LOW);
  arm.write(160);
  Serial.println("relay OFF, arm 160");
  delay(1200);
}
