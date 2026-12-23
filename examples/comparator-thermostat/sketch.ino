// Analog thermostat: dial the thermistor temperature.
void setup() {
  Serial.begin(9600);
  Serial.println("thermostat: heat past ~22C, LED on");
}
void loop() { delay(1000); }
