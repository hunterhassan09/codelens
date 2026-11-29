window.CODE_EXAMPLES = {
  python: `# Find prime numbers and compute a factorial
import math

def is_prime(n):
    """Return True if n is a prime number."""
    if n < 2:
        return False
    for i in range(2, int(math.sqrt(n)) + 1):
        if n % i == 0:
            return False
    return True

def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)

limit = int(input("Enter a limit: "))
primes = []
for number in range(limit):
    if is_prime(number):
        primes.append(number)

total = 0
while total < 100:
    total += 15

print(f"Primes below {limit}: {primes}")
print("5! =", factorial(5))
`,
  javascript: `// Simple shopping cart
const TAX_RATE = 0.08;
let cart = [];

function addItem(name, price, qty = 1) {
  if (price < 0) {
    throw new Error("Price cannot be negative");
  }
  cart.push({ name, price, qty });
}

const subtotal = (items) => items.reduce((sum, it) => sum + it.price * it.qty, 0);

function checkout() {
  let total = subtotal(cart);
  if (total > 100) {
    total = total * 0.9; // 10% discount
  } else if (total === 0) {
    console.log("Cart is empty");
    return 0;
  }
  for (const item of cart) {
    console.log(item.name + " x" + item.qty);
  }
  return total * (1 + TAX_RATE);
}

addItem("Book", 12.5, 2);
addItem("Pen", 1.2, 10);
console.log("Total:", checkout().toFixed(2));
`,
  c: `#include <stdio.h>
#include <stdlib.h>

#define SIZE 5

int sum_array(int arr[], int n) {
    int total = 0;
    for (int i = 0; i < n; i++) {
        total += arr[i];
    }
    return total;
}

int main() {
    int numbers[SIZE] = {4, 8, 15, 16, 23};
    int choice;
    printf("Enter 1 for sum, 2 for max: ");
    scanf("%d", &choice);

    if (choice == 1) {
        printf("Sum = %d\\n", sum_array(numbers, SIZE));
    } else if (choice == 2) {
        int max = numbers[0];
        for (int i = 1; i < SIZE; i++) {
            if (numbers[i] > max)
                max = numbers[i];
        }
        printf("Max = %d\\n", max);
    } else {
        printf("Invalid choice\\n");
    }
    return 0;
}
`,
  cpp: `#include <iostream>
#include <vector>
#include <string>
using namespace std;

class Student {
public:
    string name;
    int grade;
    Student(string n, int g) {
        name = n;
        grade = g;
    }
    bool passed() {
        return grade >= 50;
    }
};

int main() {
    vector<Student> students;
    students.push_back(Student("Ali", 72));
    students.push_back(Student("Sara", 45));
    int passCount = 0;
    for (auto s : students) {
        if (s.passed()) {
            cout << s.name << " passed" << endl;
            passCount++;
        } else {
            cout << s.name << " failed" << endl;
        }
    }
    cout << "Passed: " << passCount << endl;
    return 0;
}
`,
  java: `import java.util.Scanner;

public class GradeCalculator {
    static String letterGrade(int score) {
        if (score >= 90) {
            return "A";
        } else if (score >= 80) {
            return "B";
        } else if (score >= 70) {
            return "C";
        }
        return "F";
    }

    public static void main(String[] args) {
        Scanner input = new Scanner(System.in);
        System.out.print("How many scores? ");
        int count = input.nextInt();
        int sum = 0;
        for (int i = 0; i < count; i++) {
            int score = input.nextInt();
            sum += score;
            System.out.println("Grade: " + letterGrade(score));
        }
        double average = (double) sum / count;
        System.out.println("Average: " + average);
    }
}
`,
  asm: `; Count down from 5 and print "Done!" (x86-64 Linux, NASM)
section .data
    msg     db  "Done!", 10
    msglen  equ $ - msg

section .text
    global _start

_start:
    mov rcx, 5          ; counter = 5
loop_top:
    dec rcx             ; counter--
    cmp rcx, 0
    jne loop_top        ; repeat until counter is 0

    call print_msg

    mov rax, 60         ; exit system call
    xor rdi, rdi        ; exit code 0
    syscall

print_msg:
    mov rax, 1          ; write system call
    mov rdi, 1          ; stdout
    mov rsi, msg
    mov rdx, msglen
    syscall
    ret
`
};
