using System.ComponentModel.DataAnnotations;

namespace Quizeree.Api.DTOs
{
    public class AnswerDto
    {
        public int? Id { get; set; }

        [Required]
        public string AnswerText { get; set; }

        public bool? IsCorrect { get; set; }
    }
}
