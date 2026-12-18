# Compiler syntax coverage check

Each row shows the first located error for a small exercise body in a disposable Linux grader image. C and C++ used GCC 12.2 in syntax-only mode. Java used the Cove compiler driver with OpenJDK 17.0.17 and Java 8 compatibility. Only the failing programs are listed. The table records a sample of compiler messages and does not measure coverage across all possible programs.

| Language | Exercise body | First compiler error | Explanation |
| --- | --- | --- | --- |
| Java | `int n = ;` | `illegal start of expression` | Check the expression |
| Java | `if () {}` | `illegal start of expression` | Check the expression |
| Java | `if 1) {}` | `'(' expected` | Check the opening parenthesis |
| Java | `else {}` | `'else' without 'if'` | Find the matching if |
| Java | `char x = 'a;` | `unclosed character literal` | Check the single quotes |
| Java | `char x = '';` | `empty character literal` | Check the single quotes |
| Java | `/* hello` | `unclosed comment` | Close the block comment |
| Java | `int a[3;` | `']' expected` | Check the square brackets |
| Java | `int x = a[1;` | `']' expected` | Check the square brackets |
| Java | `int x = 3 + ;` | `illegal start of expression` | Check the expression |
| Java | `int x = 1 2;` | `';' expected` | Check the semicolon |
| Java | `int x = @;` | `<identifier> expected` | Check the name in the declaration |
| Java | `int n = 2; n + 1;` | `not a statement` | Check the statement |
| Java | `switch (1) { case 1 break; }` | `: or -> expected` | Check the colon |
| Java | `for (int i=0 i<3; i++) {}` | `';' expected` | Check the semicolon |
| Java | `int n = 1; if (n > 0)) {}` | `illegal start of expression` | Check the expression |
| Java | `int n = 1; if (n > 0) {` | `reached end of file while parsing` | The program ends too soon |
| Java | `int n = 1; }` | `class, interface, or enum expected` | Check where the class ends |
| Java | `int n = 1; printf("%d" n);` | `')' expected` | Check the closing parenthesis |
| Java | `int n = 1; if (n => 2) {}` | `illegal start of expression` | Check the expression |
| Java | `int 3x = 1;` | `not a statement` | Check the statement |
| Java | `int n = 1; n = (n > 0) ? 1;` | `: expected` | Check the colon |
| Java | `int n = 1; n = n # 1;` | `illegal character: '#'` | Check the highlighted character |
| Java | `char c = '\q';` | `illegal escape character` | Check the backslash |
| Java | `do {} (1);` | `while expected` | Finish the do loop |
| Java | `try {}` | `'try' without 'catch', 'finally' or resource declarations` | Check the try block |
| Java | `case 1: break;` | `orphaned case` | Check the switch block |
| Java | `int n = 1; if (n)` | `illegal start of statement` | Check the statement |
| C | `int n = ;` | `expected expression before ';' token` | Check the expression |
| C | `if () {}` | `expected expression before ')' token` | Check the expression |
| C | `if 1) {}` | `expected '(' before numeric constant` | Check the opening parenthesis |
| C | `else {}` | `'else' without a previous 'if'` | Find the matching if |
| C | `char x = 'a;` | `missing terminating ' character` | Check the single quotes |
| C | `char x = '';` | `empty character constant` | Check the single quotes |
| C | `/* hello` | `unterminated comment` | Close the block comment |
| C | `int a[3;` | `expected ']' before ';' token` | Check the square brackets |
| C | `int x = a[1;` | `'a' undeclared (first use in this function)` | Compiler message only |
| C | `int x = 3 + ;` | `expected expression before ';' token` | Check the expression |
| C | `int x = 1 2;` | `expected ',' or ';' before numeric constant` | Check the semicolon |
| C | `int x = @;` | `stray '@' in program` | Check the highlighted character |
| C | `switch (1) { case 1 break; }` | `expected ':' or '...' before 'break'` | Check the colon |
| C | `for (int i=0 i<3; i++) {}` | `expected ',' or ';' before 'i'` | Check the semicolon |
| C | `int n = 1; if (n > 0)) {}` | `expected statement before ')' token` | Check the statement |
| C | `int n = 1; if (n > 0) {` | `expected declaration or statement at end of input` | The program ends too soon |
| C | `int n = 1; }` | `expected identifier or '(' before '}' token` | Check for an extra closing brace |
| C | `int n = 1; printf("%d" n);` | `expected ')' before 'n'` | Check the closing parenthesis |
| C | `int n = 1; if (n => 2) {}` | `expected expression before '>' token` | Check the expression |
| C | `int 3x = 1;` | `invalid suffix "x" on integer constant` | Check the syntax near this line |
| C | `int n = 1; n = (n > 0) ? 1;` | `expected ':' before ';' token` | Check the colon |
| C | `int n = 1; n = n # 1;` | `stray '#' in program` | Check the highlighted character |
| C | `do {} (1);` | `expected 'while' before '(' token` | Finish the do loop |
| C | `try {}` | `'try' undeclared (first use in this function)` | Compiler message only |
| C | `case 1: break;` | `case label not within a switch statement` | Check the switch block |
| C | `int n = 1; if (n)` | `expected expression before '}' token` | Check the expression |
| C++ | `int n = ;` | `expected primary-expression before ';' token` | Check the expression |
| C++ | `if () {}` | `expected primary-expression before ')' token` | Check the expression |
| C++ | `if 1) {}` | `expected '(' before numeric constant` | Check the opening parenthesis |
| C++ | `else {}` | `'else' without a previous 'if'` | Find the matching if |
| C++ | `char x = 'a;` | `missing terminating ' character` | Check the single quotes |
| C++ | `char x = '';` | `empty character constant` | Check the single quotes |
| C++ | `/* hello` | `unterminated comment` | Close the block comment |
| C++ | `int a[3;` | `expected ']' before ';' token` | Check the square brackets |
| C++ | `int x = a[1;` | `'a' was not declared in this scope` | Compiler message only |
| C++ | `int x = 3 + ;` | `expected primary-expression before ';' token` | Check the expression |
| C++ | `int x = 1 2;` | `expected ',' or ';' before numeric constant` | Check the semicolon |
| C++ | `int x = @;` | `stray '@' in program` | Check the highlighted character |
| C++ | `switch (1) { case 1 break; }` | `expected ':' before 'break'` | Check the colon |
| C++ | `for (int i=0 i<3; i++) {}` | `expected ';' before 'i'` | Check the semicolon |
| C++ | `int n = 1; if (n > 0)) {}` | `expected primary-expression before ')' token` | Check the expression |
| C++ | `int n = 1; if (n > 0) {` | `expected '}' at end of input` | Check the closing brace |
| C++ | `int n = 1; }` | `expected declaration before '}' token` | Check for an extra closing brace |
| C++ | `int n = 1; printf("%d" n);` | `expected ')' before 'n'` | Check the closing parenthesis |
| C++ | `int n = 1; if (n => 2) {}` | `expected primary-expression before '>' token` | Check the expression |
| C++ | `int 3x = 1;` | `expected unqualified-id before numeric constant` | Check the name in the declaration |
| C++ | `int n = 1; n = (n > 0) ? 1;` | `expected ':' before ';' token` | Check the colon |
| C++ | `int n = 1; n = n # 1;` | `stray '#' in program` | Check the highlighted character |
| C++ | `do {} (1);` | `expected 'while' before '(' token` | Finish the do loop |
| C++ | `try {}` | `expected 'catch' before '}' token` | Check the try block |
| C++ | `case 1: break;` | `case label '1' not within a switch statement` | Check the switch block |
| C++ | `int n = 1; if (n)` | `expected primary-expression before '}' token` | Check the expression |
