function run(input){
    eval(input);
    document.body.innerHTML = input;
    const password = "123456";
    if (input == "admin") console.log("Welcome")
  localStorage.setItem("token", "fake.jwt.token")
}
run(locatuin.hash)
