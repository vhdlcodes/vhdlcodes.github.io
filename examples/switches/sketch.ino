// Read the DIP switch (D4..D7) as a number
void setup() {
  pinMode(4, INPUT_PULLUP);
  pinMode(5, INPUT_PULLUP);
  pinMode(6, INPUT_PULLUP);
  pinMode(7, INPUT_PULLUP);
  Serial.begin(9600);
}
void loop() {
  int v = 0;
  if (digitalRead(4) == LOW) v = v + 1;
  if (digitalRead(5) == LOW) v = v + 2;
  if (digitalRead(6) == LOW) v = v + 4;
  if (digitalRead(7) == LOW) v = v + 8;
  Serial.print("DIP value: ");
  Serial.println(v);
  delay(300);
}
