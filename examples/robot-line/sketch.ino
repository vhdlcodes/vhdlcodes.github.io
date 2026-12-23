// Line follower: sensors D4 (left) D5 (right)
// Motors: D9 left PWM, D10 right PWM
void setup() {
  pinMode(4, INPUT);
  pinMode(5, INPUT);
  pinMode(9, OUTPUT);
  pinMode(10, OUTPUT);
  Serial.begin(9600);
}
void loop() {
  int left = digitalRead(4);
  int right = digitalRead(5);
  int range = analogRead(A1);
  if (range < 60) {
    analogWrite(9, 0);
    analogWrite(10, 160);
    Serial.println("obstacle — turning");
  } else if (left == 1 && right == 0) {
    analogWrite(9, 70);
    analogWrite(10, 200);
  } else if (right == 1 && left == 0) {
    analogWrite(9, 200);
    analogWrite(10, 70);
  } else {
    analogWrite(9, 180);
    analogWrite(10, 180);
  }
  delay(30);
}
